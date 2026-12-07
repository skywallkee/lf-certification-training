import { describe, expect, it } from "vitest";
import { rehypeCopyable } from "@/lib/rehype-copyable";

type N = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: N[] };
const el = (tagName: string, children: N[] = [], properties: Record<string, unknown> = {}): N & { properties: Record<string, unknown> } => ({ type: "element", tagName, properties, children });
const text = (value: string): N => ({ type: "text", value });

describe("rehypeCopyable", () => {
  it("marks inline code and leaves code in blocks, links and buttons alone", () => {
    const inline = el("code", [text("mt-checkout")]);
    const block = el("code", [text("kubectl get pods")], { className: ["language-bash"] });
    const linked = el("code", [text("kubectl")]);
    const inButton = el("code", [text("x")]);
    const tree = { type: "root", children: [el("p", [text("In "), inline]), el("pre", [block]), el("a", [linked]), el("button", [inButton])] };
    rehypeCopyable()(tree);
    expect(inline.properties).toHaveProperty("dataCopy");
    expect(block.properties).not.toHaveProperty("dataCopy");
    expect(block.properties.className).toEqual(["language-bash"]);
    expect(linked.properties).not.toHaveProperty("dataCopy");
    expect(inButton.properties).not.toHaveProperty("dataCopy");
  });
});
