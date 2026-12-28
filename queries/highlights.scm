; Later patterns override earlier ones.

(identifier) @variable

((identifier) @type
  (#match? @type "^[A-Z]"))

((identifier) @constant
  (#match? @constant "^[A-Z][A-Z0-9_]+$"))

((identifier) @variable.builtin
  (#eq? @variable.builtin "self"))

(type_identifier) @type

((type_identifier) @type.builtin
  (#match? @type.builtin "^(Int|UInt|I8|I16|I32|I64|U8|U16|U32|U64|Usize|Float|F32|F64|Bool|Char|String|Vec|Array|Ptr|Self)$"))

(field_declaration name: (identifier) @property)
(field_initializer name: (identifier) @property)
(member_expression member: (identifier) @property)
(member_expression member: (tuple_index) @property)
(parameter name: (identifier) @variable.parameter)
(named_argument name: (identifier) @variable.parameter)
(enum_variant name: (identifier) @constructor)
(module_path (identifier) @module)

(function_declaration name: (identifier) @function)
(function_signature name: (identifier) @function)
(extern_function name: (identifier) @function)
(call_expression function: (identifier) @function.call)
(call_expression function: (member_expression member: (identifier) @function.method.call))
(call_expression function: (generic_expression name: (identifier) @function.call))
(trailing_closure_call function: (identifier) @function.call)
(trailing_closure_call function: (member_expression member: (identifier) @function.method.call))

(attribute "@" @attribute name: (identifier) @attribute)

[
  "import" "from" "as"
] @keyword.import

[
  "if" "else" "match"
] @keyword.conditional

[
  "for" "while" "loop" "repeat" "in" "step" "break" "continue"
] @keyword.repeat

[
  "return" "throw"
] @keyword.return

[
  "fn" "prop"
] @keyword.function

[
  "struct" "enum" "trait" "impl" "type" "codeset" "typelist"
] @keyword.type

[
  "let" "const" "extern" "where" "region" "scope" "unsafe" "pin" "unique" "module" "asm"
  "workload" "setup" "measure" "sink" "inout" "using" "check" "dyn" "volatile" "prove"
  "requires" "ensures" "decreases" "invariant" "forall" "exists" "freestanding" "prelude" "part"
] @keyword

[
  "spawn" "await" "join"
] @keyword.coroutine

(visibility) @keyword.modifier
(modifier) @keyword.modifier
(mutable_specifier) @keyword.modifier
(platform) @constant.builtin
(ffi_contract ["produce" "borrow" "alias" "retain" "retain_in" "consume" "out" "bytes"] @keyword.modifier)

[ "and" "or" "is" "not" ] @keyword.operator

[
  "=" "+=" "-=" "*=" "/=" "%=" "&=" "|=" "^=" "<<=" ">>="
  "==" "!=" "<" ">" "<=" ">=" "+" "-" "*" "/" "%" "??" "?" "|" "^" "&" "<<" ">>"
  "!" "~" "->" "=>" ".." "..<" "..."
] @operator

[ "(" ")" "[" "]" "{" "}" ] @punctuation.bracket
[ "," "." ":" ";" ] @punctuation.delimiter
(interpolation ["${" "}"] @punctuation.special)

(integer) @number
(float) @number.float
(boolean) @boolean
(none) @constant.builtin
(default_value) @constant.builtin
(char) @character
(string) @string
(escape_sequence) @string.escape
[ (line_comment) (block_comment) ] @comment
