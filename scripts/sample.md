# Sample page

A paragraph with *slanted*, **strong** and ~~struck~~ words, `inline code`, a [link to the readme](../README.md) and an address: https://example.com/docs. It runs on long enough to fold at the edge of the page, so that the line length and the space between lines can be judged.

中文段落：这是一段用来检查排版的文字，里面有 `代码`、**加粗** 和 [链接](../AGENTS.md)。一行放不下的时候，应该在任意两个字之间折行，标点不应该出现在奇怪的位置。

## Lists

- First item
- Second item with a longer text that has to fold onto a second line of the page to show how the lines of one item line up
  - Nested item
  - Another, with `code`
- Third item

1. Step one
2. Step two
3. Step three

- [x] Done
- [ ] Not yet

## Code

```ts
export function yOfLine(page: Page, top: number): number {
  const L = page.lines, Y = page.ys;   // both ascend
  if (L.length === 0) return 0;
  return Y[0] + "px".length;
}
```

> A quote, with a second sentence so that it folds onto another line and the bar at its side can be seen to run the whole height.
>
> Its second paragraph.

### Table

| Key | What it does | Notes |
|:----|:------------:|------:|
| `Cmd+F` | Find in the file | works on a page too |
| `Shift+Cmd+V` | Page or source | remembered |
| `Cmd+L` | Go to a line | a line of the source |

---

#### Small heading

Last paragraph.
