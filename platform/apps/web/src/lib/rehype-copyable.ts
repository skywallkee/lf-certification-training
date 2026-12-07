/**
 * Marks inline code (`like-this` in Markdown) as copyable with one click, as in the exam's task panel, where
 * namespaces, names, paths and commands copy when clicked. Code inside a fenced block keeps the block's own Copy
 * button, and code inside a link stays a plain link. The mark is the `data-copy` attribute; Markdown and
 * lesson bodies render marked code with the CopyCode component.
 */
interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const SKIP_INSIDE = new Set(["pre", "a", "button"]);

function mark(node: HastNode, skip: boolean) {
  if (node.type === "element" && node.tagName === "code" && !skip) {
    node.properties = { ...node.properties, dataCopy: "" };
    return;
  }
  const inside = skip || (node.type === "element" && SKIP_INSIDE.has(node.tagName ?? ""));
  for (const child of node.children ?? []) mark(child, inside);
}

export function rehypeCopyable() {
  return (tree: HastNode) => mark(tree, false);
}
