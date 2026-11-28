import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { InlineMarkdown, MarkdownPreview } from "./MarkdownPreview";

describe("MarkdownPreview", () => {
  it("renders GFM pipe tables as semantic table elements without raw delimiter text", () => {
    const markdown = [
      "Intro before table.",
      "",
      "| Acceptance | Implementation and proof |",
      "| --- | --- |",
      "| Sidebar navigation | Add a `Movements` page under Audit Log. |",
      "| Empty coverage | Keep warnings and show unavailable history. |",
    ].join("\n");

    const { container } = render(<MarkdownPreview content={markdown} />);

    const table = screen.getByRole("table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers).toHaveLength(2);
    expect(headers[0]).toHaveTextContent("Acceptance");
    expect(headers[1]).toHaveTextContent("Implementation and proof");

    const cells = within(table).getAllByRole("cell");
    expect(cells).toHaveLength(4);
    const secondCell = cells[1];
    expect(secondCell).toBeDefined();
    if (secondCell) {
      expect(secondCell).toHaveTextContent("Add a Movements page under Audit Log.");
      expect(within(secondCell).getByText("Movements").tagName).toBe("CODE");
    }
    expect(container).not.toHaveTextContent("| --- | --- |");
  });

  it("renders headings, nested lists, task lists, blockquotes, rules, strikethrough, and fenced code", () => {
    const markdown = [
      "# Main Heading",
      "## Section Heading",
      "### Subheading",
      "#### Detail Heading",
      "",
      "First line of paragraph",
      "continued on second line with ~~removed~~ and `inlineCode`.",
      "",
      "> Quoted architectural note",
      "",
      "---",
      "",
      "- Top bullet",
      "  - Nested bullet",
      "- [x] Done task",
      "- [ ] Pending task",
      "",
      "```ts",
      "const value = 42;",
      "```",
    ].join("\n");

    const { container } = render(<MarkdownPreview content={markdown} />);

    expect(screen.getByRole("heading", { level: 1, name: "Main Heading" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Section Heading" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Subheading" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 4, name: "Detail Heading" })).toBeInTheDocument();

    expect(container.querySelector("del")).toHaveTextContent("removed");
    expect(container.querySelector("blockquote")).toHaveTextContent("Quoted architectural note");
    expect(container.querySelector("hr")).toBeInTheDocument();
    expect(container.querySelector("ul ul")).toHaveTextContent("Nested bullet");

    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();

    const codeBlock = container.querySelector("pre.code-preview > code");
    expect(codeBlock).toHaveTextContent("const value = 42;");
  });

  it("blocks script injection and unsafe javascript URLs while opening safe links safely", () => {
    const markdown = [
      "<script>window.__xss = true;</script>",
      "",
      "[Unsafe](javascript:alert(1))",
      "",
      "[Anchor](#section-one)",
      "",
      "[Safe Docs](https://example.com/docs)",
    ].join("\n");

    const { container } = render(<MarkdownPreview content={markdown} />);

    expect(container.querySelector("script")).toBeNull();
    expect(screen.queryByRole("link", { name: "Unsafe" })).toBeNull();
    expect(screen.getByText("Unsafe")).toBeInTheDocument();

    const anchorLink = screen.getByRole("link", { name: "Anchor" });
    expect(anchorLink).toHaveAttribute("href", "#section-one");
    expect(anchorLink).not.toHaveAttribute("target");

    const safeLink = screen.getByRole("link", { name: "Safe Docs" });
    expect(safeLink).toHaveAttribute("href", "https://example.com/docs");
    expect(safeLink).toHaveAttribute("target", "_blank");
    expect(safeLink).toHaveAttribute("rel", "noreferrer");
  });
});

describe("InlineMarkdown", () => {
  it("renders inline formatting and strips unclosed trailing markers on truncated snippets", () => {
    const snippet =
      "**TLDR :** Ready with *italic*, ~~old~~, `commit` and [docs](https://example.com) plus **unclosed";

    const { container } = render(<InlineMarkdown text={snippet} />);

    expect(screen.getByText("TLDR :").tagName).toBe("STRONG");
    expect(screen.getByText("italic").tagName).toBe("EM");
    expect(screen.getByText("old").tagName).toBe("DEL");
    expect(screen.getByText("commit")).toHaveClass("code-chip");
    expect(screen.getByRole("link", { name: "docs" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
    expect(container).toHaveTextContent("plus unclosed");
  });

  it("strips duplicate leading H1 when stripLeadingHeading matches", () => {
    const markdown = [
      "# Home Cockpit UI Ideas",
      "",
      "## Option 2",
      "",
      "Body text.",
    ].join("\n");

    render(<MarkdownPreview content={markdown} stripLeadingHeading="Home Cockpit UI Ideas" />);

    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Option 2" })).toBeVisible();
    expect(screen.getByText("Body text.")).toBeVisible();
  });
});
