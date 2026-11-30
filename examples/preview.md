# Preview example

Edit this document to try the live preview. Markdown supports **bold**,
*emphasis*, ~~strikethrough~~, and `inline code`.

- [x] Open the example
- [ ] Edit a line and save

| Feature | Renderer |
| --- | --- |
| Markdown | MD4C |
| Equations | KaTeX |
| Diagrams | Pele |

Euler's identity is $e^{i\pi}+1=0$.

$$
\sum_{k=1}^{n} k = \frac{n(n+1)}{2}
$$

```mermaid
flowchart LR
    Source[Markdown] --> Core[C parser]
    Core --> Preview[Preview]
```

![MDEditor icon](./mdeditor.png)
