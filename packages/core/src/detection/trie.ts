interface TrieNode<T> {
  children: Map<number, TrieNode<T>>;
  entries: T[];
  fail: TrieNode<T> | null;
}

function createNode<T>(): TrieNode<T> {
  return { children: new Map(), entries: [], fail: null };
}

export class PatternTrie<T> {
  private root: TrieNode<T> = createNode();
  private built = false;

  insert(pattern: string, data: T): void {
    this.built = false;
    let node = this.root;
    const lower = pattern.toLowerCase();
    for (let i = 0; i < lower.length; i++) {
      const ch = lower.charCodeAt(i);
      let child = node.children.get(ch);
      if (!child) {
        child = createNode();
        node.children.set(ch, child);
      }
      node = child;
    }
    node.entries.push(data);
  }

  private build(): void {
    if (this.built) return;
    const queue: TrieNode<T>[] = [];
    for (const child of this.root.children.values()) {
      child.fail = this.root;
      queue.push(child);
    }
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++]!;
      for (const [ch, child] of current.children) {
        let f = current.fail;
        while (f && !f.children.has(ch)) f = f.fail;
        child.fail = f ? f.children.get(ch)! : this.root;
        if (child.fail === child) child.fail = this.root;
        if (child.fail.entries.length > 0) {
          child.entries = child.entries.concat(child.fail.entries);
        }
        queue.push(child);
      }
    }
    this.built = true;
  }

  search(input: string): T[] {
    this.build();
    const results: T[] = [];
    const seen = new Set<T>();
    let node = this.root;
    const lower = input.toLowerCase();

    for (let i = 0; i < lower.length; i++) {
      const ch = lower.charCodeAt(i);
      while (node !== this.root && !node.children.has(ch)) {
        node = node.fail ?? this.root;
      }
      node = node.children.get(ch) ?? this.root;
      for (const entry of node.entries) {
        if (!seen.has(entry)) {
          seen.add(entry);
          results.push(entry);
        }
      }
    }

    return results;
  }
}
