/** One heading in the outline tree. */
export interface OutlineNode<T> {
  heading: T;
  level: number;
  children: OutlineNode<T>[];
}

/** A row ready to render: depth for indentation, path as a stable identity for collapsing. */
export interface OutlineRow<T> {
  heading: T;
  level: number;
  depth: number;
  path: string;
  hasChildren: boolean;
}

/**
 * Nest headings by level.
 *
 * The tree only uses relative levels: `#` then `###` nests the third level under the first, exactly
 * like a skipped level in a printed table of contents, instead of inventing an empty parent.
 */
export function outlineTree<T extends { level: number }>(headings: T[]): OutlineNode<T>[] {
  const roots: OutlineNode<T>[] = [];
  const open: OutlineNode<T>[] = [];
  for (const heading of headings) {
    const node: OutlineNode<T> = { heading, level: heading.level, children: [] };
    while (open.length && open[open.length - 1]!.level >= node.level) open.pop();
    (open.length ? open[open.length - 1]!.children : roots).push(node);
    open.push(node);
  }
  return roots;
}

/** Flatten the tree to rows, skipping the descendants of collapsed nodes. */
export function outlineRows<T extends { level: number }>(
  nodes: OutlineNode<T>[],
  collapsed: ReadonlySet<string>,
  prefix = '',
  depth = 0,
): OutlineRow<T>[] {
  const rows: OutlineRow<T>[] = [];
  nodes.forEach((node, index) => {
    const path = prefix ? `${prefix}.${index}` : String(index);
    rows.push({ heading: node.heading, level: node.level, depth, path, hasChildren: node.children.length > 0 });
    if (node.children.length && !collapsed.has(path)) rows.push(...outlineRows(node.children, collapsed, path, depth + 1));
  });
  return rows;
}
