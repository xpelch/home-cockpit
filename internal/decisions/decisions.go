package decisions

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/xpelch/home-cockpit/internal/actions"
	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

const (
	ChoiceApprove = "approve"
	ChoiceOptionA = "option-a"
	ChoiceOptionB = "option-b"
	ChoiceDefer   = "defer"
	ChoiceDrop    = "drop"

	sidecarMarkerPrefix = "<!-- cockpit-decisions-json:"
	sidecarMarkerSuffix = "-->"

	decisionTitleLimit  = 110
	decisionDetailLimit = 2000
)

// DecisionItem represents a single decision point extracted from a handoff or ticket EXPLAIN.
type DecisionItem struct {
	Index   int      `json:"index"`
	Title   string   `json:"title"`
	Detail  string   `json:"detail,omitempty"`
	Options []string `json:"options,omitempty"`
	Choice  string   `json:"choice,omitempty"`
	Note    string   `json:"note,omitempty"`
}

// DecisionGroup groups all decisions belonging to one handoff or ticket.
type DecisionGroup struct {
	SourceKind     string         `json:"sourceKind"`
	SourceID       string         `json:"sourceId"`
	Title          string         `json:"title"`
	RelativePath   string         `json:"relativePath"`
	SidecarPath    string         `json:"sidecarPath"`
	Items          []DecisionItem `json:"items"`
	DecidedCount   int            `json:"decidedCount"`
	DispatchPrompt string         `json:"dispatchPrompt"`
}

// SaveAnswerRequest records Xavier's choice for one DecisionItem.
type SaveAnswerRequest struct {
	SourceKind string `json:"sourceKind"`
	SourceID   string `json:"sourceId"`
	ItemIndex  int    `json:"itemIndex"`
	Choice     string `json:"choice"`
	Note       string `json:"note"`
}

type sidecarPayload struct {
	Items []storedAnswer `json:"items"`
}

type storedAnswer struct {
	Index  int    `json:"index"`
	Choice string `json:"choice,omitempty"`
	Note   string `json:"note,omitempty"`
}

var (
	numberedItemRegex = regexp.MustCompile(`^\d+\.\s+(.*)$`)
	optionAPattern    = regexp.MustCompile(`(?i)\boption\s+a\b`)
	optionBPattern    = regexp.MustCompile(`(?i)\boption\s+b\b`)
)

// CollectDecisionGroups scans unarchived handoffs and active tickets for pending decisions.
func CollectDecisionGroups(
	homeRoot string,
	config workspace.Config,
	handoffs []scanner.Handoff,
	tickets []scanner.Ticket,
) ([]DecisionGroup, error) {
	groups := make([]DecisionGroup, 0)

	for _, handoff := range handoffs {
		if handoff.Kind == scanner.HandoffKindAutoResume {
			continue
		}
		if !handoff.HasDecisions && len(handoff.Decisions) == 0 {
			continue
		}
		sourcePath := filepath.Join(homeRoot, filepath.FromSlash(handoff.RelativePath))
		raw, err := os.ReadFile(sourcePath)
		if err != nil {
			continue
		}
		items := parseHandoffDecisionItems(string(raw))
		if len(items) == 0 {
			continue
		}
		sidecarRel := handoffSidecarRelPath(config, handoff.Filename)
		group := buildGroup(homeRoot, "handoff", handoff.Filename, handoff.Title, handoff.RelativePath, sidecarRel, items)
		groups = append(groups, group)
	}

	for _, ticket := range tickets {
		explainRel := findExplainFile(ticket.Files)
		if explainRel == "" {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(homeRoot, filepath.FromSlash(explainRel)))
		if err != nil {
			continue
		}
		items := parseExplainDecisionItems(string(raw))
		if len(items) == 0 {
			continue
		}
		sidecarRel := ticketSidecarRelPath(config, ticket.Key)
		group := buildGroup(homeRoot, "ticket", ticket.Key, ticket.Title, explainRel, sidecarRel, items)
		groups = append(groups, group)
	}

	return groups, nil
}

// SaveDecisionAnswer persists a choice + note into the Markdown sidecar and returns the updated DecisionGroup.
func SaveDecisionAnswer(
	homeRoot string,
	config workspace.Config,
	handoffs []scanner.Handoff,
	tickets []scanner.Ticket,
	request SaveAnswerRequest,
) (DecisionGroup, error) {
	if !isValidChoice(request.Choice) {
		return DecisionGroup{}, fmt.Errorf("invalid decision choice %q", request.Choice)
	}
	if err := validateSourceID(request.SourceID); err != nil {
		return DecisionGroup{}, err
	}

	groups, err := CollectDecisionGroups(homeRoot, config, handoffs, tickets)
	if err != nil {
		return DecisionGroup{}, err
	}

	var target *DecisionGroup
	for index := range groups {
		if groups[index].SourceKind == request.SourceKind && groups[index].SourceID == request.SourceID {
			target = &groups[index]
			break
		}
	}
	if target == nil {
		return DecisionGroup{}, fmt.Errorf("decision source %s/%s not found", request.SourceKind, request.SourceID)
	}

	foundItem := false
	for index := range target.Items {
		if target.Items[index].Index == request.ItemIndex {
			target.Items[index].Choice = request.Choice
			target.Items[index].Note = strings.TrimSpace(request.Note)
			foundItem = true
			break
		}
	}
	if !foundItem {
		return DecisionGroup{}, fmt.Errorf("decision item %d not found in %s", request.ItemIndex, request.SourceID)
	}

	sidecarAbs := filepath.Join(homeRoot, filepath.FromSlash(target.SidecarPath))
	resolvedSidecar, err := actions.ResolveWithinAllowedRoots(sidecarAbs, []string{homeRoot})
	if err != nil {
		return DecisionGroup{}, err
	}

	if err := os.MkdirAll(filepath.Dir(resolvedSidecar), 0o755); err != nil {
		return DecisionGroup{}, fmt.Errorf("create sidecar dir: %w", err)
	}

	markdown := renderSidecarMarkdown(*target)
	if err := os.WriteFile(resolvedSidecar, []byte(markdown), 0o644); err != nil {
		return DecisionGroup{}, fmt.Errorf("write sidecar %s: %w", resolvedSidecar, err)
	}

	recomputeCountsAndPrompt(target)
	return *target, nil
}

func buildGroup(
	homeRoot string,
	sourceKind string,
	sourceID string,
	title string,
	relativePath string,
	sidecarRel string,
	items []DecisionItem,
) DecisionGroup {
	answers := loadSidecarAnswers(filepath.Join(homeRoot, filepath.FromSlash(sidecarRel)))
	for index := range items {
		if answer, ok := answers[items[index].Index]; ok {
			items[index].Choice = answer.Choice
			items[index].Note = answer.Note
		}
	}

	group := DecisionGroup{
		SourceKind:   sourceKind,
		SourceID:     sourceID,
		Title:        title,
		RelativePath: relativePath,
		SidecarPath:  sidecarRel,
		Items:        items,
	}
	recomputeCountsAndPrompt(&group)
	return group
}

func recomputeCountsAndPrompt(group *DecisionGroup) {
	decided := 0
	for _, item := range group.Items {
		if item.Choice != "" || item.Note != "" {
			decided++
		}
	}
	group.DecidedCount = decided
	group.DispatchPrompt = buildDispatchPrompt(*group)
}

func buildDispatchPrompt(group DecisionGroup) string {
	var builder strings.Builder
	fmt.Fprintf(&builder, "Decisions for %s (%s):\n", group.SourceID, group.RelativePath)
	hasAny := false
	for _, item := range group.Items {
		if item.Choice == "" && item.Note == "" {
			continue
		}
		hasAny = true
		label := choiceDisplayLabel(item.Choice)
		if label == "" {
			label = "NOTE"
		}
		fmt.Fprintf(&builder, "- #%d %s -> [%s]", item.Index, item.Title, label)
		if item.Note != "" {
			fmt.Fprintf(&builder, " (%s)", item.Note)
		}
		builder.WriteString("\n")
	}
	if !hasAny {
		fmt.Fprintf(&builder, "Review %s and record decisions before proceeding.", group.RelativePath)
	} else {
		builder.WriteString("Apply these decisions and continue.")
	}
	return strings.TrimSpace(builder.String())
}

func parseHandoffDecisionItems(markdown string) []DecisionItem {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	items := make([]DecisionItem, 0)
	inDecisions := false
	currentIdx := -1
	var detailLines []string

	flushCurrent := func() {
		if currentIdx >= 0 && currentIdx < len(items) {
			joined := strings.TrimSpace(strings.Join(detailLines, " "))
			items[currentIdx].Detail = truncate(joined, decisionDetailLimit)
			items[currentIdx].Options = detectOptions(items[currentIdx].Title + " " + joined)
		}
		detailLines = nil
	}

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		lower := strings.ToLower(trimmed)

		if strings.HasPrefix(lower, "## ") {
			if strings.Contains(lower, "decision") {
				inDecisions = true
				continue
			}
			if inDecisions {
				break
			}
		}

		if !inDecisions || trimmed == "" {
			continue
		}

		isIndented := strings.HasPrefix(rawLine, "  ") || strings.HasPrefix(rawLine, "\t")
		if isIndented {
			if currentIdx >= 0 {
				detailLines = append(detailLines, strings.TrimSpace(strings.TrimLeft(trimmed, "-* ")))
			}
			continue
		}

		var itemText string
		if match := numberedItemRegex.FindStringSubmatch(trimmed); len(match) == 2 {
			itemText = match[1]
		} else if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* ") {
			itemText = strings.TrimSpace(trimmed[2:])
		}

		if itemText != "" {
			flushCurrent()
			title, rest := splitDecisionTitleAndRest(stripBold(itemText))
			items = append(items, DecisionItem{
				Index: len(items) + 1,
				Title: title,
			})
			currentIdx = len(items) - 1
			if rest != "" {
				detailLines = append(detailLines, rest)
			}
		} else if currentIdx >= 0 {
			detailLines = append(detailLines, stripBold(trimmed))
		}
	}

	flushCurrent()
	return items
}

func parseExplainDecisionItems(markdown string) []DecisionItem {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	items := make([]DecisionItem, 0)
	inSection := false

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		lower := strings.ToLower(trimmed)

		if strings.HasPrefix(lower, "## ") {
			if strings.Contains(lower, "trancher") ||
				strings.Contains(lower, "questions ouvertes") ||
				strings.Contains(lower, "conditions") {
				inSection = true
				continue
			}
			if inSection {
				inSection = false
			}
		}

		if !inSection || trimmed == "" {
			continue
		}

		var itemText string
		if match := numberedItemRegex.FindStringSubmatch(trimmed); len(match) == 2 {
			itemText = match[1]
		} else if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* ") {
			itemText = strings.TrimSpace(trimmed[2:])
		}
		if itemText == "" {
			continue
		}

		lowerItem := strings.ToLower(itemText)
		if strings.HasPrefix(lowerItem, "levées") || strings.Contains(lowerItem, "aucun blocage") {
			continue
		}
		title, rest := splitDecisionTitleAndRest(stripBold(itemText))
		detail := truncate(rest, decisionDetailLimit)
		items = append(items, DecisionItem{
			Index:   len(items) + 1,
			Title:   title,
			Detail:  detail,
			Options: detectOptions(title + " " + detail),
		})
	}

	return items
}

func detectOptions(text string) []string {
	hasA := optionAPattern.MatchString(text)
	hasB := optionBPattern.MatchString(text)
	if hasA && hasB {
		return []string{ChoiceOptionA, ChoiceOptionB}
	}
	return nil
}

func loadSidecarAnswers(sidecarPath string) map[int]storedAnswer {
	answers := make(map[int]storedAnswer)
	raw, err := os.ReadFile(sidecarPath)
	if errors.Is(err, os.ErrNotExist) || err != nil {
		return answers
	}

	text := string(raw)
	start := strings.Index(text, sidecarMarkerPrefix)
	if start < 0 {
		return answers
	}
	rest := text[start+len(sidecarMarkerPrefix):]
	end := strings.Index(rest, sidecarMarkerSuffix)
	if end < 0 {
		return answers
	}

	jsonBody := strings.TrimSpace(rest[:end])
	var payload sidecarPayload
	if err := json.Unmarshal([]byte(jsonBody), &payload); err != nil {
		return answers
	}

	for _, item := range payload.Items {
		answers[item.Index] = item
	}
	return answers
}

func renderSidecarMarkdown(group DecisionGroup) string {
	var builder strings.Builder
	fmt.Fprintf(&builder, "# Decisions: %s\n\n", group.Title)
	fmt.Fprintf(&builder, "Source: `%s`\n\n", group.RelativePath)

	answers := make([]storedAnswer, 0, len(group.Items))
	for _, item := range group.Items {
		statusLabel := choiceDisplayLabel(item.Choice)
		if statusLabel == "" {
			statusLabel = "Pending"
		}
		fmt.Fprintf(&builder, "%d. **[%s]** %s", item.Index, statusLabel, item.Title)
		if item.Note != "" {
			fmt.Fprintf(&builder, " — %s", item.Note)
		}
		builder.WriteString("\n")
		if item.Choice != "" || item.Note != "" {
			answers = append(answers, storedAnswer{
				Index:  item.Index,
				Choice: item.Choice,
				Note:   item.Note,
			})
		}
	}

	encoded, _ := json.Marshal(sidecarPayload{Items: answers})
	fmt.Fprintf(&builder, "\n%s %s %s\n", sidecarMarkerPrefix, string(encoded), sidecarMarkerSuffix)
	return builder.String()
}

func choiceDisplayLabel(choice string) string {
	switch choice {
	case ChoiceApprove:
		return "APPROVE"
	case ChoiceOptionA:
		return "OPTION A"
	case ChoiceOptionB:
		return "OPTION B"
	case ChoiceDefer:
		return "DEFER"
	case ChoiceDrop:
		return "DROP"
	default:
		return ""
	}
}

func isValidChoice(choice string) bool {
	switch choice {
	case "", ChoiceApprove, ChoiceOptionA, ChoiceOptionB, ChoiceDefer, ChoiceDrop:
		return true
	default:
		return false
	}
}

func validateSourceID(sourceID string) error {
	trimmed := strings.TrimSpace(sourceID)
	if trimmed == "" || trimmed == "." || trimmed == ".." || strings.ContainsAny(trimmed, `/\`) {
		return fmt.Errorf("invalid sourceId %q", sourceID)
	}
	return nil
}

func handoffSidecarRelPath(config workspace.Config, filename string) string {
	stem := strings.TrimSuffix(filename, filepath.Ext(filename))
	return filepath.ToSlash(filepath.Join(config.HandoffsDir, stem+".decisions.md"))
}

func ticketSidecarRelPath(config workspace.Config, ticketKey string) string {
	return filepath.ToSlash(filepath.Join(config.TicketsDir, ticketKey, "DECISIONS-LOG.md"))
}

func findExplainFile(files []string) string {
	for _, filePath := range files {
		base := strings.ToLower(filepath.Base(filePath))
		if strings.HasPrefix(base, "explain") && strings.HasSuffix(base, ".md") {
			return filePath
		}
	}
	return ""
}

func stripBold(text string) string {
	return strings.ReplaceAll(text, "**", "")
}

func splitDecisionTitleAndRest(text string) (string, string) {
	trimmed := strings.TrimSpace(text)
	if idx := strings.Index(trimmed, ". "); idx > 0 && utf8.RuneCountInString(trimmed[:idx+1]) <= decisionTitleLimit {
		return strings.TrimSpace(trimmed[:idx+1]), strings.TrimSpace(trimmed[idx+2:])
	}

	runes := []rune(trimmed)
	if len(runes) <= decisionTitleLimit {
		return trimmed, ""
	}

	cut := decisionTitleLimit
	minWordBoundary := decisionTitleLimit / 2
	for i := decisionTitleLimit; i >= minWordBoundary; i-- {
		if runes[i] == ' ' {
			cut = i
			break
		}
	}
	return strings.TrimSpace(string(runes[:cut])), strings.TrimSpace(string(runes[cut:]))
}

func truncate(text string, limit int) string {
	if limit <= 3 {
		return ""
	}
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	cut := limit - 3
	minWordBoundary := cut - (cut * 30 / 100)
	for i := cut; i >= minWordBoundary; i-- {
		if runes[i] == ' ' {
			cut = i
			break
		}
	}
	return strings.TrimSpace(string(runes[:cut])) + "..."
}
