package actions

import (
	"context"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
)

const folderPickerTimeout = 5 * time.Minute

// BuildFolderPickerCommand constructs the OS-native folder selection command without a shell.
func BuildFolderPickerCommand(
	goos string,
	initialDir string,
	hasPwsh bool,
	hasZenity bool,
	hasKdialog bool,
) (string, []string, error) {
	trimmedDir := strings.TrimSpace(initialDir)

	switch goos {
	case "windows":
		escapedDir := strings.ReplaceAll(trimmedDir, `'`, `''`)
		lines := []string{
			"Add-Type -AssemblyName System.Windows.Forms;",
			"[System.Windows.Forms.Application]::EnableVisualStyles();",
			"$owner = New-Object System.Windows.Forms.Form;",
			"$owner.TopMost = $true;",
			"$owner.ShowInTaskbar = $false;",
			"$owner.FormBorderStyle = 'None';",
			"$owner.StartPosition = 'CenterScreen';",
			"$owner.Width = 1;",
			"$owner.Height = 1;",
			"$owner.Opacity = 0;",
			"$dialog = New-Object System.Windows.Forms.FolderBrowserDialog;",
			"$dialog.Description = 'Select a home-repo folder';",
			"$dialog.UseDescriptionForTitle = $true;",
		}
		if escapedDir != "" {
			lines = append(lines, fmt.Sprintf("$dialog.SelectedPath = '%s';", escapedDir))
		}
		lines = append(
			lines,
			"try { $owner.Show(); $owner.Activate(); if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) } } finally { $dialog.Dispose(); $owner.Dispose() }",
		)
		executable := "powershell"
		if hasPwsh {
			executable = "pwsh"
		}
		return executable, []string{"-NoProfile", "-STA", "-WindowStyle", "Hidden", "-Command", strings.Join(lines, " ")}, nil

	case "darwin":
		script := `POSIX path of (choose folder with prompt "Select a home-repo folder")`
		if trimmedDir != "" {
			escapedDir := strings.ReplaceAll(trimmedDir, `"`, `\"`)
			script = fmt.Sprintf(`POSIX path of (choose folder with prompt "Select a home-repo folder" default location POSIX file "%s")`, escapedDir)
		}
		return "osascript", []string{"-e", "activate", "-e", script}, nil

	default:
		if hasZenity {
			args := []string{"--file-selection", "--directory", "--title=Select a home-repo folder"}
			if trimmedDir != "" {
				args = append(args, "--filename="+strings.TrimRight(trimmedDir, "/")+"/")
			}
			return "zenity", args, nil
		}
		if hasKdialog {
			target := trimmedDir
			if target == "" {
				target = "."
			}
			return "kdialog", []string{"--getexistingdirectory", target}, nil
		}
		return "", nil, fmt.Errorf("no supported folder picker (zenity or kdialog) found")
	}
}

// PickFolder opens an OS-native folder dialog and returns the selected path or cancelled=true if dismissed.
func PickFolder(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	initialDir string,
) (string, bool, error) {
	return PickFolderWithOptions(ctx, runner, initialDir, runtime.GOOS, exec.LookPath)
}

// PickFolderWithOptions opens an OS-native folder dialog using explicit OS and binary lookup hooks.
func PickFolderWithOptions(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	initialDir string,
	goos string,
	lookPath func(string) (string, error),
) (string, bool, error) {
	hasPwsh := false
	hasZenity := false
	hasKdialog := false
	if lookPath == nil {
		lookPath = exec.LookPath
	}

	switch goos {
	case "windows":
		_, pwshErr := lookPath("pwsh")
		hasPwsh = pwshErr == nil
	case "darwin":
	default:
		_, zenityErr := lookPath("zenity")
		hasZenity = zenityErr == nil
		_, kdialogErr := lookPath("kdialog")
		hasKdialog = kdialogErr == nil
	}

	executable, args, err := BuildFolderPickerCommand(goos, initialDir, hasPwsh, hasZenity, hasKdialog)
	if err != nil {
		return "", false, err
	}

	cmdCtx, cancel := context.WithTimeout(ctx, folderPickerTimeout)
	defer cancel()

	output, runErr := runner.Run(cmdCtx, initialDir, executable, args...)
	selected := strings.TrimSpace(string(output))
	if runErr != nil {
		lowerErr := strings.ToLower(runErr.Error())
		if strings.Contains(string(output), "User canceled") || (selected == "" && strings.Contains(lowerErr, "exit status 1")) {
			return "", true, nil
		}
		return "", false, fmt.Errorf("folder picker %s: %w (%s)", executable, runErr, selected)
	}

	if selected == "" {
		return "", true, nil
	}
	return selected, false, nil
}
