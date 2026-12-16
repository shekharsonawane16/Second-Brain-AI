
// Converts Markdown into HTML, plain text, and word count.

// Protects HTML special characters from being treated as HTML code.
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;") // Replaces every & symbol.
    .replace(/</g, "&lt;") // Replaces every < symbol.
    .replace(/>/g, "&gt;") // Replaces every > symbol.
    .replace(/"/g, "&quot;") // Replaces every double quote.
    .replace(/'/g, "&#39;"); // Replaces every single quote.
}

// Converts inline Markdown formatting like bold, italic, code, and links into HTML.
function inline(s: string): string {
  return escapeHtml(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>") // Converts backtick text into code.
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>") // Converts **text** into bold.
    .replace(/__([^_]+)__/g, "<strong>$1</strong>") // Also converts __text__ into bold.
    .replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<em>$2</em>") // Converts *text* into italic.
    .replace(/(^|[\s(])_([^_\n]+)_/g, "$1<em>$2</em>") // Also converts _text_ into italic.
    .replace(/~~([^~]+)~~/g, "<del>$1</del>") // Converts ~~text~~ into strikethrough.
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'); // Converts Markdown links into HTML links.
}

/** Small Markdown renderer without external libraries, for trusted notes. */
export function renderMarkdown(source: string): string {
  // Normalizes line breaks and splits the content into individual lines.
  const lines = source.replace(/\r\n/g, "\n").split("\n");

  const out: string[] = []; // Stores the generated HTML.

  let inCode = false; // Tracks whether we are inside a code block.
  let list: "ul" | "ol" | null = null; // Tracks the current list type.
  let listIndent = -1; // Tracks the current list indentation.

  // Closes the current list and resets its tracking variables.
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
      listIndent = -1;
    }
  };

  // Processes each Markdown line one by one.
  for (const line of lines) {

    // Detects the opening or closing backticks of a code block.
    if (/^```/.test(line.trim())) {
      if (inCode) {
        out.push("</code></pre>");
        inCode = false;
      } else {
        closeList();
        out.push('<pre><code>');
        inCode = true;
      }
      continue; // Skips the remaining checks for this line.
    }

    // Escapes code content without applying Markdown formatting.
    if (inCode) {
      out.push(`${escapeHtml(line)}\n`);
      continue;
    }

    // Detects headings from H1 to H4.
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length; // Determines the heading level from # symbols.
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
      continue;
    }

    // Detects horizontal dividers such as ---, *** and ___.
    if (/^\s*([-*_])\1\1+\s*$/.test(line)) {
      closeList();
      out.push("<hr />");
      continue;
    }

    // Detects blockquotes starting with >.
    if (/^\s*>\s?/.test(line)) {
      closeList();
      out.push(`<blockquote>${inline(line.replace(/^\s*>\s?/, ""))}</blockquote>`);
      continue;
    }

    // Detects checklist items such as - [x] Done and - [ ] Pending.
    const check = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (check) {
      if (list !== "ul") {
        closeList();
        out.push('<ul class="md-check">');
        list = "ul";
      }

      // Marks completed checklist items with a check mark.
      out.push(`<li class="md-check-item${check[1].toLowerCase() === "x" ? " is-done" : ""}"><span class="md-box">${check[1].toLowerCase() === "x" ? "✓" : ""}</span><span>${inline(check[2])}</span></li>`);
      continue;
    }

    // Detects unordered list items starting with - or *.
    const ul = /^(\s*)[-*]\s+(.*)$/.exec(line);
    if (ul) {
      const indent = ul[1].length; // Counts spaces before the list item.

      // Opens a new list when its type or indentation changes.
      if (list !== "ul" || listIndent !== indent) {
        closeList();
        out.push(indent >= 2 ? '<ul class="md-nested">' : "<ul>");
        list = "ul";
        listIndent = indent;
      }

      out.push(`<li>${inline(ul[2])}</li>`);
      continue;
    }

    // Detects numbered list items such as 1. HTML or 2) CSS.
    const ol = /^(\s*)(\d+)[.)]\s+(.*)$/.exec(line);
    if (ol) {
      const indent = ol[1].length; // Counts spaces before the list item.

      // Opens a new ordered list when its type or indentation changes.
      if (list !== "ol" || listIndent !== indent) {
        closeList();
        const start = Number(ol[2]); // Gets the starting list number.
        out.push(`<ol${indent >= 2 ? ' class="md-nested"' : ""}${start !== 1 ? ` start="${start}"` : ""}>`);
        list = "ol";
        listIndent = indent;
      }

      out.push(`<li>${inline(ol[3])}</li>`);
      continue;
    }

    // Skips empty lines and closes any open list.
    if (!line.trim()) {
      closeList();
      continue;
    }

    // Converts any remaining normal text into a paragraph.
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }

  // Closes any code block or list still open at the end.
  if (inCode) out.push("</code></pre>");
  closeList();

  // Combines all generated HTML into one string.
  return out.join("\n");
}

// Removes Markdown formatting and returns readable plain text.
export function markdownToPlainText(source: string): string {
  return source
    .replace(/```[\s\S]*?```/g, " ") // Removes code blocks.
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ") // Removes Markdown images.
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // Keeps link text but removes its URL.
    .replace(/[#>*_`~\-]+/g, " ") // Removes common Markdown symbols.
    .replace(/\s+/g, " ") // Replaces multiple spaces with one space.
    .trim(); // Removes spaces from the beginning and end.
}

// Counts the words in Markdown content.
export function wordCount(source: string): number {
  const text = markdownToPlainText(source); // Converts Markdown into plain text first.
  return text ? text.split(/\s+/).length : 0; // Counts words or returns zero.
}
