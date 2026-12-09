// @vitest-environment happy-dom
// Pins the Arrow 1.0.6 behaviors that docs/arrow-in-labs.md relies on. If an Arrow upgrade changes
// one of these, the rulebook is out of date: update the doc and the guard in arrow-guard.test.ts.
import { html, reactive } from "@arrow-js/core";
import { describe, expect, it } from "vitest";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(template: ReturnType<typeof html>): HTMLElement {
  const root = document.createElement("div");
  document.body.append(root);
  template(root);
  return root;
}

async function collectUncaught(run: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const record = (error: Error) => seen.push(error.message);
  process.on("uncaughtException", record);
  try {
    await run();
  } finally {
    process.off("uncaughtException", record);
  }
  return seen;
}

describe("Arrow 1.0.6 template rules", () => {
  it("renders a plain slot once and a function slot on every change", async () => {
    const state = reactive({ n: 1 });
    const root = mount(html`<p>${state.n}|${() => state.n}</p>`);
    state.n = 2;
    await settle();
    expect(root.textContent).toBe("1|2");
  });

  it("rejects a partial attribute value", () => {
    // arrow-ok: this test asserts that Arrow REJECTS a partial attribute value
    const build = () => mount(html`<p class="tab ${() => "on"}">x</p>`);
    expect(build).toThrow(/Invalid HTML position/);
  });

  it("rejects a literal HTML comment inside a template", () => {
    // arrow-ok: this test asserts that Arrow REJECTS a literal HTML comment
    const build = () => mount(html`<p><!-- note -->x</p>`);
    expect(build).toThrow(/Invalid HTML position/);
  });

  it("removes an attribute when its whole-value expression returns false", async () => {
    const state = reactive({ off: true });
    const root = mount(html`<button disabled="${() => state.off}">x</button>`);
    expect(root.querySelector("button")?.hasAttribute("disabled")).toBe(true);
    state.off = false;
    await settle();
    expect(root.querySelector("button")?.hasAttribute("disabled")).toBe(false);
  });

  it("escapes text slots and writes raw HTML only through .innerHTML", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const text = mount(html`<p>${evil}</p>`);
    expect(text.querySelector("img")).toBeNull();
    expect(text.querySelector("p")?.textContent).toBe(evil);
    // arrow-ok: this test asserts that raw HTML is written ONLY through .innerHTML
    const raw = mount(html`<p .innerHTML="${evil}"></p>`);
    expect(raw.querySelector("img")).not.toBeNull();
  });

  it("calls a bare function in a text slot as a binding and prints its result", () => {
    const root = mount(html`<p>${() => "result"}</p>`);
    expect(root.textContent).toBe("result");
  });

  it("renders false, null and undefined as nothing and 0 as 0", () => {
    const root = mount(html`<p>${false}|${null}|${undefined}|${0}|${""}</p>`);
    expect(root.textContent).toBe("|||0|");
  });

  it("proxies an object stored in reactive state, so identity is lost", () => {
    const node = document.createElement("div");
    const holder = reactive({ node });
    expect(holder.node === node).toBe(false);
  });
});

describe("Arrow 1.0.6 cleanup", () => {
  it("keeps running a function binding after its root is emptied by hand", async () => {
    const state = reactive({ n: 0 });
    let runs = 0;
    const root = mount(
      html`<p>
        ${() => {
          runs += 1;
          return state.n;
        }}
      </p>`,
    );
    const before = runs;
    root.replaceChildren();
    state.n = 1;
    await settle();
    expect(runs).toBeGreaterThan(before);
  });

  it("stops the binding when the template is unmounted by Arrow (a conditional goes false)", async () => {
    const state = reactive({ show: true, n: 0 });
    let runs = 0;
    mount(
      html`<div>
        ${() =>
          state.show
            ? html`<p>
                ${() => {
                  runs += 1;
                  return state.n;
                }}
                ${html`<b>${() => state.n}</b>`}
              </p>`
            : ""}
      </div>`,
    );
    state.show = false;
    await settle();
    const after = runs;
    state.n = 5;
    await settle();
    expect(runs).toBe(after);
  });
});

describe("Arrow 1.0.6 list behavior", () => {
  const rows = (root: HTMLElement) =>
    Array.from(root.querySelectorAll("li")).map((li) => li.textContent?.trim());

  it("keeps DOM state by position in an unkeyed list when a row is removed", async () => {
    const state = reactive({ items: ["a", "b", "c"] });
    const root = mount(
      html`<ul>
        ${() => state.items.map((name) => html`<li><button>${name}</button></li>`)}
      </ul>`,
    );
    root.querySelector("button")?.setAttribute("data-armed", "yes");
    state.items = ["b", "c"];
    await settle();
    expect(rows(root)).toEqual(["b", "c"]);
    expect(root.querySelector("button")?.getAttribute("data-armed")).toBe("yes");
  });

  it("moves DOM state with the row in a keyed list", async () => {
    const state = reactive({ items: ["a", "b", "c"] });
    const root = mount(
      html`<ul>
        ${() => state.items.map((name) => html`<li><button>${name}</button></li>`.key(name))}
      </ul>`,
    );
    root.querySelector("button")?.setAttribute("data-armed", "yes");
    state.items = ["b", "c"];
    await settle();
    expect(rows(root)).toEqual(["b", "c"]);
    expect(root.querySelector("button")?.getAttribute("data-armed")).toBeNull();
  });

  it("raises uncaught errors for a function binding nested in a list binding", async () => {
    const state = reactive<{ space: "run" | "build"; cur: string }>({ space: "run", cur: "x" });
    const lists = { run: ["x", "y"], build: ["p", "q", "r"] };
    const seen = await collectUncaught(async () => {
      mount(
        html`<nav>
          ${() =>
            lists[state.space].map((id) =>
              // arrow-ok: this test asserts that Arrow THROWS on a nested binding
              html`<a aria-current="${() => (state.cur === id ? "page" : "false")}">${id}</a>`.key(
                `${state.space}/${id}`,
              ),
            )}
        </nav>`,
      );
      await settle();
      state.space = "build";
      state.cur = "p";
      await settle();
      await settle();
    });
    expect(seen.some((m) => m.includes("is not a function"))).toBe(true);
  });

  it("is safe when the row reads plain values computed inside the list binding", async () => {
    const state = reactive<{ space: "run" | "build"; cur: string }>({ space: "run", cur: "x" });
    const lists = { run: ["x", "y"], build: ["p", "q", "r"] };
    const seen = await collectUncaught(async () => {
      const root = mount(
        html`<nav>
          ${() => {
            const { space, cur } = state;
            return lists[space].map((id) =>
              html`<a aria-current="${cur === id ? "page" : "false"}">${id}</a>`.key(
                `${space}/${id}`,
              ),
            );
          }}
        </nav>`,
      );
      await settle();
      state.space = "build";
      state.cur = "p";
      await settle();
      await settle();
      expect(root.querySelector('[aria-current="page"]')?.textContent).toBe("p");
    });
    expect(seen).toEqual([]);
  });

  it("tolerates a function binding inside a conditional template that reads the same state", async () => {
    const state = reactive<{ link: string | null }>({ link: "https://a.test" });
    const seen = await collectUncaught(async () => {
      const root = mount(
        html`<div>
          ${() => (state.link === null ? "" : html`<a href="${() => state.link ?? ""}">Join</a>`)}
        </div>`,
      );
      await settle();
      state.link = null;
      await settle();
      await settle();
      state.link = "https://b.test";
      await settle();
      expect(root.querySelector("a")?.getAttribute("href")).toBe("https://b.test");
    });
    expect(seen).toEqual([]);
  });

  it("prints a function's source when a reused row passes a function to a plain slot", async () => {
    const state = reactive({ live: false, n: 1 });
    const cell = () => (state.live ? () => `live ${state.n}` : `static ${state.n}`);
    const root = mount(html`<div>${() => html`<span>${cell()}</span>`}</div>`);
    expect(root.textContent).toBe("static 1");
    state.live = true;
    await settle();
    expect(root.textContent).toContain("=>");
  });
});
