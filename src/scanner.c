// The parts of Prismio's lexical rules that depend on position.
#include "tree_sitter/parser.h"

#include <stdbool.h>
#include <string.h>

enum TokenType {
  PAREN_OPEN,
  BRACKET_OPEN,
  QUESTION,
  STAR,
  AMP,
  TYPE_ARGS_OPEN,
  BLOCK_COMMENT,
  STRING_TEXT,
  TRIPLE_TEXT,
  LINE_END,
  INTEGER,
  FLOAT,
  IS,
  LET_GUARD,
  ERROR_SENTINEL,
};

void *tree_sitter_prismio_external_scanner_create(void) { return NULL; }
void tree_sitter_prismio_external_scanner_destroy(void *payload) { (void)payload; }
unsigned tree_sitter_prismio_external_scanner_serialize(void *payload, char *buffer) {
  (void)payload;
  (void)buffer;
  return 0;
}
void tree_sitter_prismio_external_scanner_deserialize(void *payload, const char *buffer, unsigned length) {
  (void)payload;
  (void)buffer;
  (void)length;
}

// Controls that reorder how a line is displayed; the compiler refuses them raw.
static bool is_bidi_control(int32_t c) {
  return (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069);
}

static bool block_comment(TSLexer *lexer) {
  unsigned depth = 1;
  while (depth > 0) {
    if (lexer->eof(lexer)) return false;
    int32_t c = lexer->lookahead;
    if (is_bidi_control(c)) return false;
    lexer->advance(lexer, false);
    if (c == '/' && lexer->lookahead == '*') {
      lexer->advance(lexer, false);
      depth++;
    } else if (c == '*' && lexer->lookahead == '/') {
      lexer->advance(lexer, false);
      depth--;
    }
  }
  lexer->mark_end(lexer);
  lexer->result_symbol = BLOCK_COMMENT;
  return true;
}

static bool is_word(int32_t c) {
  return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c > 127;
}

// The compiler's looksLikeTypeArgs: from just past a `<`, only type syntax up to
// the matching `>`, then `(`, `.` or `{`.
static bool looks_like_type_args(TSLexer *lexer) {
  int angle = 1;
  int paren = 0;
  bool function_type = false;
  bool after_name = false;
  for (unsigned steps = 0; steps < 2000 && !lexer->eof(lexer); steps++) {
    int32_t c = lexer->lookahead;
    if (c == '<') {
      angle++;
    } else if (c == '>') {
      angle--;
      if (angle == 0) {
        lexer->advance(lexer, false);
        while (lexer->lookahead == ' ' || lexer->lookahead == '\t') lexer->advance(lexer, false);
        return lexer->lookahead == '(' || lexer->lookahead == '.' || lexer->lookahead == '{';
      }
    } else if (is_word(c)) {
      // Two names in a row are an expression, unless the first qualifies a type.
      if (after_name) return false;
      char word[9] = {0};
      unsigned n = 0;
      while (is_word(lexer->lookahead)) {
        if (n < 8) word[n] = (char)lexer->lookahead;
        n++;
        lexer->advance(lexer, false);
      }
      if (n == 2 && (strcmp(word, "fn") == 0 || strcmp(word, "Fn") == 0)) function_type = true;
      after_name = strcmp(word, "mut") && strcmp(word, "volatile") && strcmp(word, "dyn") && strcmp(word, "impl");
      continue;
    } else if (c == '-') {
      lexer->advance(lexer, false);
      if (!function_type || lexer->lookahead != '>') return false;
    } else if (c == '(' || c == ')') {
      if (!function_type) return false;
      paren += c == '(' ? 1 : -1;
      if (paren < 0) return false;
    } else if (!(c == ',' || c == '[' || c == ']' || c == '?' || c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == ';')) {
      return false;
    }
    if (c != ' ' && c != '\t' && c != '\n' && c != '\r') after_name = false;
    lexer->advance(lexer, false);
  }
  return false;
}

// Text of a string, up to what ends it or interrupts it. Nothing is skipped first.
static bool string_text(TSLexer *lexer, bool triple) {
  bool any = false;
  lexer->result_symbol = triple ? TRIPLE_TEXT : STRING_TEXT;
  while (!lexer->eof(lexer)) {
    int32_t c = lexer->lookahead;
    if (c == '$') {
      // A `$` with no `{` is text.
      lexer->mark_end(lexer);
      lexer->advance(lexer, false);
      if (lexer->lookahead == '{') return any;
    } else if (c == '"') {
      if (!triple) break;
      lexer->mark_end(lexer);
      unsigned quotes = 0;
      while (lexer->lookahead == '"' && quotes < 3) {
        lexer->advance(lexer, false);
        quotes++;
      }
      if (quotes == 3) return any;
    } else if (is_bidi_control(c) || (!triple && (c == '\\' || c == '\n'))) {
      break;
    } else {
      lexer->advance(lexer, false);
    }
    any = true;
    lexer->mark_end(lexer);
  }
  lexer->mark_end(lexer);
  return any;
}

static bool is_digit_of(int32_t c, int radix) {
  if (radix == 16) return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
  return c >= '0' && c < '0' + radix;
}

// Digits with `_` between two of them. False when a `_` ends the run.
static bool digits(TSLexer *lexer, int radix) {
  bool underscore = false;
  while (is_digit_of(lexer->lookahead, radix) || lexer->lookahead == '_') {
    underscore = lexer->lookahead == '_';
    lexer->advance(lexer, false);
  }
  return !underscore;
}

static bool number(TSLexer *lexer, const bool *valid_symbols) {
  bool decimal = true;
  bool is_float = false;
  int32_t first = lexer->lookahead;
  lexer->advance(lexer, false);
  if (first == '0') {
    int32_t mark = lexer->lookahead;
    int radix = mark == 'x' || mark == 'X' ? 16 : mark == 'o' || mark == 'O' ? 8 : mark == 'b' || mark == 'B' ? 2 : 10;
    if (radix != 10) {
      decimal = false;
      lexer->advance(lexer, false);
      if (!is_digit_of(lexer->lookahead, radix) || !digits(lexer, radix)) return false;
    }
  }
  if (decimal) {
    if (!digits(lexer, 10)) return false;
    lexer->mark_end(lexer);
    if (lexer->lookahead == '.') {
      lexer->advance(lexer, false);
      // `0..n` and `1.method` end the number before the dot.
      if (!is_digit_of(lexer->lookahead, 10)) goto done;
      if (!digits(lexer, 10)) return false;
      is_float = true;
      lexer->mark_end(lexer);
    }
    if (lexer->lookahead == 'e' || lexer->lookahead == 'E') {
      lexer->advance(lexer, false);
      if (lexer->lookahead == '+' || lexer->lookahead == '-') lexer->advance(lexer, false);
      if (is_digit_of(lexer->lookahead, 10)) {
        if (!digits(lexer, 10)) return false;
        is_float = true;
        lexer->mark_end(lexer);
      }
    }
    goto done;
  }
  lexer->mark_end(lexer);
done:
  lexer->result_symbol = is_float ? FLOAT : INTEGER;
  return valid_symbols[is_float ? FLOAT : INTEGER];
}

// Reads `word` if it is next and ends there.
static bool keyword(TSLexer *lexer, const char *word) {
  for (; *word; word++) {
    if (lexer->lookahead != *word) return false;
    lexer->advance(lexer, false);
  }
  return !is_word(lexer->lookahead);
}

bool tree_sitter_prismio_external_scanner_scan(void *payload, TSLexer *lexer, const bool *valid_symbols) {
  (void)payload;
  bool recovering = valid_symbols[ERROR_SENTINEL];
  bool newline = false;
  if (!recovering && (valid_symbols[STRING_TEXT] || valid_symbols[TRIPLE_TEXT])) {
    return string_text(lexer, valid_symbols[TRIPLE_TEXT]);
  }

  while (lexer->lookahead == ' ' || lexer->lookahead == '\t' || lexer->lookahead == '\r' || lexer->lookahead == '\n') {
    if (lexer->lookahead == '\n') newline = true;
    lexer->advance(lexer, true);
  }

  int32_t c = lexer->lookahead;

  // Before a comment is read, which would lose the line break in front of it.
  if (!recovering && valid_symbols[LINE_END] && (newline || c == '}') && c != ',') {
    lexer->mark_end(lexer);
    lexer->result_symbol = LINE_END;
    return true;
  }

  // `is` is an operator between two operands: `x is(3)` and `x is not(4)` read as calls.
  if (!recovering && c == 'i' && valid_symbols[IS]) {
    if (!keyword(lexer, "is") || lexer->lookahead == '(') return false;
    lexer->mark_end(lexer);
    while (lexer->lookahead == ' ' || lexer->lookahead == '\t') lexer->advance(lexer, false);
    if (lexer->lookahead == 'n' && keyword(lexer, "not") && lexer->lookahead == '(') return false;
    lexer->result_symbol = IS;
    return true;
  }

  // Nothing, ahead of an `if let` pattern that is not `_`. `mut` is read first.
  if (!recovering && valid_symbols[LET_GUARD]) {
    lexer->mark_end(lexer);
    lexer->result_symbol = LET_GUARD;
    if (c == '_') return !keyword(lexer, "_");
    if (c == 'm') return !keyword(lexer, "mut");
    return c != '/';
  }

  if (c >= '0' && c <= '9' && (valid_symbols[INTEGER] || valid_symbols[FLOAT])) return number(lexer, valid_symbols);

  if (c == '/' && valid_symbols[BLOCK_COMMENT]) {
    lexer->advance(lexer, false);
    if (lexer->lookahead != '*') return false;
    lexer->advance(lexer, false);
    return block_comment(lexer);
  }
  if (recovering) return false;

  if (c == '<' && valid_symbols[TYPE_ARGS_OPEN]) {
    lexer->advance(lexer, false);
    lexer->mark_end(lexer);
    if (lexer->lookahead == '<' || lexer->lookahead == '=') return false;
    if (!looks_like_type_args(lexer)) return false;
    lexer->result_symbol = TYPE_ARGS_OPEN;
    return true;
  }

  // A `*` or `&` that starts a line starts a statement.
  if (c == '*' && valid_symbols[STAR] && !newline) {
    lexer->advance(lexer, false);
    if (lexer->lookahead == '=') return false;
    lexer->mark_end(lexer);
    lexer->result_symbol = STAR;
    return true;
  }
  if (c == '&' && valid_symbols[AMP] && !newline) {
    lexer->advance(lexer, false);
    if (lexer->lookahead == '=' || lexer->lookahead == '&') return false;
    lexer->mark_end(lexer);
    lexer->result_symbol = AMP;
    return true;
  }

  if (newline) return false;

  enum TokenType token;
  if (c == '(' && valid_symbols[PAREN_OPEN]) {
    token = PAREN_OPEN;
  } else if (c == '[' && valid_symbols[BRACKET_OPEN]) {
    token = BRACKET_OPEN;
  } else if (c == '?' && valid_symbols[QUESTION]) {
    token = QUESTION;
  } else {
    return false;
  }
  lexer->advance(lexer, false);
  if (token == QUESTION && lexer->lookahead == '?') return false;
  lexer->mark_end(lexer);
  lexer->result_symbol = token;
  return true;
}
