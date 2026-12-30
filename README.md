# tree-sitter-prismio

A [tree-sitter](https://tree-sitter.github.io/) grammar for [Prismio](https://github.com/prismio-lang/prismio) (`.psm`).

```bash
npm install
npx tree-sitter generate      # after editing grammar.js or src/scanner.c
npx tree-sitter test          # the corpus in test/corpus
npx tree-sitter build --wasm  # tree-sitter-prismio.wasm
scripts/parse-repo.sh ../prismio
```

The first `.wasm` build downloads wasi-sdk (about 600 MB unpacked) and binaryen
into `~/.cache/tree-sitter`.

## Keeping it in step with the compiler

`src/parse` in the compiler is the reference. After a syntax change there, add a
corpus case, update `grammar.js`, and run `scripts/parse-repo.sh`. The keyword
lists come from `prismio dump-tokens`. A contextual word the grammar uses as a
keyword must also be listed in `CONTEXTUAL` in `grammar.js`, or it stops working
as a name.

## Where it differs from the compiler

The grammar is meant for editors and code indexing, so it accepts more than the
compiler does. It is not a validator.

- `(`, `[` and `?` continue an expression only on the same line, as in the
  compiler. The one case not followed: a `/* */` comment at the start of a line,
  with the `(` after it on that line.
- `prove (a) > 1` reads as a call of `prove`.
- Rules the compiler enforces beyond syntax are not here: conflicting modifiers,
  duplicate type parameters, `match` exhaustiveness and the like. A few Unicode
  controls inside strings are accepted too.
- A variant pattern such as `Some(v)` in a `match` arm is a `call_expression`;
  `Shape.Rect { w, h }` is a `struct_pattern`.
- Recovery after a syntax error is coarser than the compiler's: an unclosed
  bracket can swallow the declarations that follow it.
