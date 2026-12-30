/**
 * Tree-sitter grammar for Prismio (.psm).
 *
 * The compiler's parser (prismio/src/parse) is the reference. src/scanner.c
 * holds what depends on position:
 *   - `(`, `[`, `?`, `*` and `&` continue an expression only on the same line;
 *   - `<` opens type arguments only when what follows reads as `Name<...>(`;
 *   - block comments nest;
 *   - the text of a string, so `//` and `/*` in it are not comments.
 * One rule is here: in a condition, a loop header or a contract clause a `{`
 * opens the body, so those positions use `_head`, an expression with no struct
 * literal and no trailing closure.
 */

const PREC = {
  or: 1, and: 2, equality: 3, compare: 4, coalesce: 5, bitor: 6, bitxor: 7,
  bitand: 8, shift: 9, add: 10, mul: 11, cast: 12, unary: 13, postfix: 14,
};

/** Words that mean something in one position and are names everywhere else. */
const CONTEXTUAL = [
  'packed', 'align', 'inline', 'hot', 'cold', 'section', 'export', 'naked',
  'async', 'ghost', 'lemma', 'noinline', 'noreturn', 'repr', 'spawn', 'join',
  'await', 'pin', 'scope', 'unsafe', 'repeat', 'x86_64', 'arm64', 'windows',
  'linux', 'macos', 'step', 'from', 'type', 'prop', 'workload', 'setup',
  'measure', 'module', 'asm', 'codeset', 'typelist', 'using', 'volatile', 'public',
  'private', 'internal', 'const', 'unique', 'prove', 'exists', 'forall', 'borrow',
  'produce', 'alias', 'retain', 'retain_in', 'consume', 'out', 'bytes', 'check',
  'dyn', 'Fn', 'requires', 'ensures', 'decreases', 'invariant',
];

const commaSep1 = (rule) => seq(rule, repeat(seq(',', rule)), optional(','));
const commaSep = (rule) => optional(commaSep1(rule));
/** Two to four of them. */
const tupleOf = (rule) => seq(
  rule, ',', rule, optional(seq(',', rule, optional(seq(',', rule)))), optional(','),
);
/** Members separated by commas or only by a line break. */
const members = ($, rule) => repeat(choice($.attribute, seq(rule, choice(',', $._line_end))));

/** The expression forms, once for general positions and once for `_head`. */
function expressionRules($, self) {
  const binary = (op, level, assoc = prec.left) =>
    assoc(level, seq(field('left', self), field('operator', op), field('right', self)));
  return {
    binary: choice(
      binary('or', PREC.or),
      binary('and', PREC.and),
      binary(choice('==', '!=', alias($._is, 'is'), alias(seq($._is, 'not'), 'is not')), PREC.equality),
      binary(choice('<', '>', '<=', '>='), PREC.compare),
      binary('??', PREC.coalesce, prec.right),
      binary('|', PREC.bitor),
      binary('^', PREC.bitxor),
      binary(alias($._amp, '&'), PREC.bitand),
      binary(choice('<<', '>>'), PREC.shift),
      binary(choice('+', '-'), PREC.add),
      binary(choice(alias($._star, '*'), '/', '%'), PREC.mul),
    ),
    unary: prec(PREC.unary, choice(
      seq(field('operator', choice('-', '!', 'not', '~', '*')), field('operand', self)),
      seq(field('operator', '&'), optional($.mutable_specifier), field('operand', self)),
    )),
    cast: prec.left(PREC.cast, seq(field('value', self), 'as', field('type', $._type))),
    call: prec(PREC.postfix, seq(field('function', self), field('arguments', $.arguments))),
    member: prec(PREC.postfix, seq(
      field('object', self), '.',
      field('member', choice($._name, alias('default', $.identifier), $.tuple_index)),
    )),
    index: prec(PREC.postfix, seq(
      field('object', self), alias($._bracket_open, '['),
      field('index', choice($._expression, $.range)), ']',
    )),
    try: prec(PREC.postfix, seq(self, alias($._question, '?'))),
  };
}

module.exports = grammar({
  name: 'prismio',

  externals: ($) => [
    $._paren_open,
    $._bracket_open,
    $._question,
    $._star,
    $._amp,
    $._type_args_open,
    $.block_comment,
    $._string_text,
    $._triple_text,
    $._line_end,
    $.integer,
    $.float,
    $._is,
    $._let_guard,
    $._error_sentinel,
  ],

  extras: ($) => [/\s/, $.line_comment, $.block_comment],

  word: ($) => $.identifier,

  reserved: {
    global: (_) => [
      'import', 'match', 'if', 'else', 'and', 'or', 'not', 'true', 'false',
      'break', 'continue', 'return', 'throw', 'while', 'loop', 'for', 'in', 'let',
      'struct', 'impl', 'enum', 'trait', 'where', 'fn', 'extern', 'mut', 'as',
      'inout', 'sink', 'region', 'none', 'default',
    ],
  },

  supertypes: ($) => [],

  conflicts: ($) => [
    [$.match_expression, $.tagged_expression],
    [$._name, $.pattern_path],
    [$._statement, $.tagged_expression],
    [$._name, $.quantifier_expression],
    [$._name, $.prove_statement],
    [$._name, $.repeat_statement],
    [$._name, $.unsafe_block],
    [$._name, $.scope_statement],
    [$.platform, $._name],
    [$._name, $._binding],
    [$.modifier, $._binding],
  ],

  rules: {
    source_file: ($) => seq(optional($.module_header), repeat($._item)),

    line_comment: (_) => token(seq('//', /[^\n\u202A-\u202E\u2066-\u2069]*/)),

    // ASCII first: most names are, and the Unicode tables cost a search per character.
    identifier: (_) => token(new RustRegex('[A-Za-z_][A-Za-z0-9_]*([\\p{XID_Continue}--[\\x00-\\x7f\u200C\u200D]][\\p{XID_Continue}--[\u200C\u200D]]*)?|[\\p{XID_Start}--[\\x00-\\x7f]][\\p{XID_Continue}--[\u200C\u200D]]*')),

    // -------------------------------------------------------------------------
    // Items
    // -------------------------------------------------------------------------

    module_header: ($) => prec.right(seq('module', repeat1(choice(
      'prelude', 'part',
      seq('freestanding', optional(seq(alias($._paren_open, '('), commaSep($.identifier), ')'))),
    )))),

    // A tag goes above a declaration, so one with nothing after it is an error.
    _item: ($) => seq(repeat($.attribute), $._declaration),
    _declaration: ($) => choice(
      $.import_declaration,
      $.function_declaration,
      $.extern_function,
      $.extern_variable,
      $.struct_declaration,
      $.enum_declaration,
      $.codeset_declaration,
      $.typelist_declaration,
      $.type_alias,
      $.trait_declaration,
      $.impl_declaration,
      $.variable_declaration,
      $.workload_declaration,
      $.module_asm,
      $.platform_items,
    ),

    attribute: ($) => prec.right(seq(
      '@', field('name', alias(token.immediate(/[A-Za-z_]\w*/), $.identifier)),
      optional(seq(alias($._paren_open, '('), commaSep($.attribute_argument), ')')),
    )),
    attribute_argument: ($) => seq(
      optional(seq(field('name', $.identifier), ':')),
      field('value', choice($.identifier, $.integer, $.string, $.boolean, $.primitive_word)),
    ),
    primitive_word: (_) => choice('default', 'none', 'if', 'for', 'else', 'return', 'loop', 'while'),

    platform_items: ($) => seq(field('platform', $.platform), '{', repeat($._item), '}'),
    platform: (_) => choice('windows', 'linux', 'macos', 'x86_64', 'arm64'),

    // import a.b.c [as d] | import {a, b as c} from d | import * from d
    // from d import {a} | from d import *
    import_declaration: ($) => choice(
      prec.right(seq('import', field('path', $.module_path),
        optional(alias(token('.*'), '.*')), optional(seq('as', field('alias', $.identifier))))),
      seq('import', $.import_group, 'from', field('from', $.module_path)),
      seq('import', '*', 'from', field('from', $.module_path)),
      seq('from', field('from', $.module_path), 'import', choice($.import_group, '*')),
    ),
    import_group: ($) => seq('{', commaSep1($.import_entry), '}'),
    import_entry: ($) => seq(
      field('name', $._path_segment), optional(seq('as', field('alias', $.identifier))),
    ),
    module_path: ($) => prec.left(seq($._path_segment, repeat(seq('.', $._path_segment)))),
    _path_segment: ($) => choice($.identifier, alias(choice('match', 'default', 'enum', 'trait', 'struct', 'impl', 'fn', 'region'), $.identifier)),

    // Words that mean something in one position and are names everywhere else.
    _name: ($) => choice($.identifier, ...CONTEXTUAL.map((word) => alias(word, $.identifier))),

    visibility: (_) => choice('public', 'private', 'internal'),

    modifier: ($) => choice(
      'cold', 'hot', 'noinline', 'noreturn', 'export', 'naked', 'async', 'ghost', 'lemma', 'const', 'packed',
      seq('repr', alias($._paren_open, '('), 'C', ')'),
      seq('inline', optional(seq(alias($._paren_open, '('), choice('always', 'never'), ')'))),
      seq('section', alias($._paren_open, '('), $.string, ')'),
      seq('align', alias($._paren_open, '('), $.integer, ')'),
    ),

    function_declaration: ($) => seq(
      optional($.visibility),
      repeat($.modifier),
      choice('fn', 'prop'),
      $._signature,
      optional($._function_clauses),
      field('body', $.block),
    ),
    _signature: ($) => prec.right(seq(
      field('name', choice($._name, alias('default', $.identifier))),
      optional(field('type_parameters', $.type_parameters)),
      field('parameters', $.parameters),
      optional(seq('->', optional($.return_binder), field('return_type', $._type))),
      optional($.where_clause),
    )),
    return_binder: ($) => seq(field('name', $.identifier), ':'),

    _requires: ($) => seq(field('kind', 'requires'), field('condition', $._head)),
    _ensures: ($) => seq(field('kind', 'ensures'), field('condition', $._head)),
    _decreases: ($) => seq(field('kind', 'decreases'), field('condition', $._head)),
    _invariant: ($) => seq(field('kind', 'invariant'), field('condition', $._head)),
    _function_clauses: ($) => choice(
      seq(repeat1(alias($._requires, $.contract_clause)), repeat(alias($._ensures, $.contract_clause)),
        repeat(alias($._decreases, $.contract_clause))),
      seq(repeat1(alias($._ensures, $.contract_clause)), repeat(alias($._decreases, $.contract_clause))),
      repeat1(alias($._decreases, $.contract_clause)),
    ),
    _loop_clauses: ($) => choice(
      seq(repeat1(alias($._invariant, $.contract_clause)), repeat(alias($._decreases, $.contract_clause))),
      repeat1(alias($._decreases, $.contract_clause)),
    ),

    // Packs come after the other parameters.
    parameters: ($) => seq(
      choice('(', alias($._paren_open, '(')),
      optional(choice(
        seq($.parameter, repeat(seq(',', alias($._typed_parameter, $.parameter))), repeat(seq(',', $._last_parameter)), optional(',')),
        seq($._last_parameter, repeat(seq(',', $._last_parameter)), optional(',')),
      )),
      ')',
    ),
    _last_parameter: ($) => choice($.variadic, alias($._pack, $.parameter)),
    _pack: ($) => seq(
      repeat($.attribute),
      optional(field('convention', choice('sink', 'inout'))),
      optional('unique'),
      '...',
      field('name', $._name),
      optional(seq(':', field('type', $._type), optional($.ffi_contract))),
    ),
    variadic: (_) => '...',
    _extern_parameters: ($) => seq(
      choice('(', alias($._paren_open, '(')), commaSep(choice(alias($._extern_parameter, $.parameter), $.variadic)), ')',
    ),
    _extern_parameter: ($) => seq(
      repeat($.attribute), field('name', $._name), ':', field('type', $._type), optional($.ffi_contract),
    ),
    parameter: ($) => seq(
      repeat($.attribute),
      optional(field('convention', choice('sink', 'inout'))),
      optional('unique'),
      field('name', $._name),
      optional(seq(':', field('type', $._type), optional($.ffi_contract))),
      optional(seq('=', field('default', $._expression))),
    ),
    _typed_parameter: ($) => seq(
      repeat($.attribute),
      optional(field('convention', choice('sink', 'inout'))),
      optional('unique'),
      field('name', $._name),
      ':', field('type', $._type), optional($.ffi_contract),
      optional(seq('=', field('default', $._expression))),
    ),
    ffi_contract: ($) => prec.right(choice(
      seq(choice('produce', 'retain_in'),
        optional(seq(alias($._paren_open, '('), choice($.identifier, $.integer), ')'))),
      'borrow', 'bytes', 'retain', 'consume', 'out', 'alias',
    )),

    extern_function: ($) => prec.right(seq(
      optional($.visibility), 'extern', 'fn',
      field('name', $.identifier),
      field('parameters', alias($._extern_parameters, $.parameters)),
      optional(seq('->', field('return_type', $._type), optional($.ffi_contract))),
    )),
    extern_variable: ($) => seq(
      optional($.visibility), 'extern', 'let', optional($.mutable_specifier),
      field('name', $.identifier), ':', field('type', $._type),
    ),

    type_parameters: ($) => seq(choice('<', alias($._type_args_open, '<')), commaSep1($.type_parameter), '>'),
    type_parameter: ($) => seq(repeat($.attribute), field('name', $.identifier), optional(seq(':', $.bounds))),
    bounds: ($) => prec.left(seq($._bound, repeat(seq('+', $._bound)))),
    _bound: ($) => choice($._type, alias($._closure_bound, $.function_type)),
    _closure_bound: ($) => prec.right(seq(
      'Fn', choice('(', alias($._paren_open, '(')), commaSep($._type), ')', '->', field('return_type', $._type),
    )),
    where_clause: ($) => prec.right(seq('where', commaSep1($.where_bound))),
    where_bound: ($) => seq(field('name', $.identifier), ':', $.bounds),

    struct_declaration: ($) => seq(
      optional($.visibility), repeat($.modifier), 'struct',
      field('name', $.identifier),
      optional(field('type_parameters', $.type_parameters)),
      optional($.where_clause),
      field('body', $.field_list),
    ),
    field_list: ($) => seq('{', members($, choice($.field_declaration, $.struct_declaration)), '}'),
    field_declaration: ($) => seq(
      optional($.visibility),
      optional(seq('borrow', optional($.mutable_specifier))),
      field('name', $._name), ':',
      field('type', choice($._type, $.anonymous_struct)),
      optional(seq('=', field('value', $._expression))),
    ),
    anonymous_struct: ($) => seq('struct', $.field_list),

    enum_declaration: ($) => seq(
      optional($.visibility), 'enum',
      field('name', $.identifier),
      optional(field('type_parameters', $.type_parameters)),
      optional(seq(':', field('repr', $._type))),
      field('body', $.variant_list),
    ),
    codeset_declaration: ($) => seq(
      optional($.visibility), 'codeset',
      field('name', $.identifier),
      optional(seq(':', field('repr', $._type))),
      field('body', alias($._codeset_list, $.variant_list)),
    ),
    _codeset_list: ($) => seq('{', members($, alias($._codeset_entry, $.enum_variant)), '}'),
    _codeset_entry: ($) => prec.right(seq(
      field('name', $.identifier), optional(seq('=', field('value', $._expression))),
    )),
    variant_list: ($) => seq('{', members($, $.enum_variant), '}'),
    enum_variant: ($) => prec.right(seq(
      field('name', $.identifier),
      optional(choice(
        seq(choice('(', alias($._paren_open, '(')), commaSep($.variant_field), ')'),
        $.field_list,
      )),
      optional(seq('=', field('value', $._expression))),
    )),
    variant_field: ($) => seq(optional(seq(field('name', $.identifier), ':')), field('type', $._type)),

    typelist_declaration: ($) => seq(
      optional($.visibility), 'typelist', field('name', $.identifier),
      choice(
        seq('{', commaSep($._typelist_entry), '}'),
        seq(choice('(', alias($._paren_open, '(')), commaSep($._typelist_entry), ')'),
      ),
    ),
    _typelist_entry: ($) => $.variant_field,

    type_alias: ($) => prec.right(seq(
      optional($.visibility), 'type', field('name', $.identifier),
      optional(field('type_parameters', $.type_parameters)),
      optional(seq(':', $.bounds)),
      optional(seq('=', field('type', $._type))),
    )),

    trait_declaration: ($) => seq(
      'trait',
      field('name', $.identifier),
      optional(field('type_parameters', $.type_parameters)),
      optional(seq(':', field('supertraits', $.bounds))),
      optional($.where_clause),
      field('body', $.trait_body),
    ),
    trait_body: ($) => seq('{', repeat(choice(
      $.function_signature, alias($._trait_constant, $.associated_constant),
      alias($._trait_type, $.type_alias), $.attribute,
    )), '}'),
    function_signature: ($) => prec.right(seq(
      optional($.visibility), repeat($.modifier),
      choice('fn', 'prop'), $._signature, optional($._function_clauses),
      optional(field('body', $.block)),
    )),
    associated_constant: ($) => prec.right(seq(
      optional($.visibility), 'let', field('name', $.identifier), ':',
      field('type', $._type), optional(seq('=', field('value', $._expression))),
    )),

    _trait_constant: ($) => prec.right(seq(
      optional($.visibility), 'let', field('name', $.identifier), ':', field('type', $._type),
    )),
    _trait_type: ($) => prec.right(seq(
      optional($.visibility), 'type', field('name', $.identifier), optional(seq(':', $.bounds)),
    )),

    impl_declaration: ($) => seq(
      'impl',
      optional(field('type_parameters', $.type_parameters)),
      optional(seq(field('trait', $._type), 'for')),
      field('type', $._type),
      optional(seq('check', $._type)),
      optional($.where_clause),
      field('body', $.impl_body),
    ),
    impl_body: ($) => seq('{', repeat(choice($.function_declaration, $.associated_constant, $.type_alias, $.attribute)), '}'),

    workload_declaration: ($) => seq(
      'workload', field('name', $.identifier), '{',
      repeat(choice(
        seq('setup', $.block),
        seq('measure', $.block),
        seq('repeat', $.integer),
      )),
      '}',
    ),

    module_asm: ($) => seq('asm', $.string),

    // -------------------------------------------------------------------------
    // Types
    // -------------------------------------------------------------------------

    _type: ($) => choice(
      $.type_identifier,
      $.generic_type,
      $.scoped_type,
      $.optional_type,
      $.array_type,
      $.function_type,
      $.tuple_type,
      $.dyn_type,
      $.impl_type,
    ),
    type_identifier: ($) => alias($.identifier, 'name'),
    generic_type: ($) => prec(1, seq(
      field('name', $.type_identifier),
      field('arguments', $.type_arguments),
    )),
    type_arguments: ($) => seq(
      choice('<', alias($._type_args_open, '<')),
      commaSep1(choice($._type, $._const_argument, $.volatile_type, $.mutable_type, $.associated_binding)),
      '>',
    ),
    volatile_type: ($) => seq('volatile', choice($._type, $.mutable_type)),
    mutable_type: ($) => seq('mut', choice($._type, $.volatile_type)),
    _const_argument: ($) => choice($.integer, $.const_expression, alias($._const_call, $.call_expression)),
    const_expression: ($) => choice(
      prec.left(1, seq($._const_operand, choice('+', '-', alias($._star, '*'), '/'), $._const_operand)),
      seq(choice('(', alias($._paren_open, '(')), $._const_operand, ')'),
    ),
    _const_operand: ($) => choice($.identifier, $.integer, $.const_expression, alias($._const_call, $.call_expression)),
    _const_call: ($) => seq(
      field('function', $.identifier), alias($._paren_open, '('), commaSep(choice($.identifier, $.integer)), ')',
    ),
    associated_binding: ($) => seq($.identifier, '=', $._type),
    scoped_type: ($) => prec.left(2, seq(field('scope', $._type), '.', field('name', $.type_identifier))),
    optional_type: ($) => prec.left(3, seq($._type, choice('?', alias($._question, '?')))),
    array_type: ($) => seq(choice('[', alias($._bracket_open, '[')), $._type, optional(seq(';', $._expression)), ']'),
    function_type: ($) => prec.right(seq(
      'fn',
      choice('(', alias($._paren_open, '(')), optional('using'), commaSep($._type), ')',
      optional(seq('->', field('return_type', $._type))),
    )),
    tuple_type: ($) => seq(
      choice('(', alias($._paren_open, '(')), optional(choice($.function_type, $.optional_type, tupleOf($._type))), ')',
    ),
    dyn_type: ($) => seq('dyn', $._type),
    impl_type: ($) => prec.right(seq('impl', $._type, repeat(seq('+', $._type)))),
    mutable_specifier: (_) => 'mut',

    // -------------------------------------------------------------------------
    // Statements
    // -------------------------------------------------------------------------

    block: ($) => seq('{', repeat($._statement), '}'),

    _statement: ($) => choice(
      alias($.local_declaration, $.variable_declaration),
      alias($.nested_function, $.function_declaration),
      $._flow_statement,
      $.assignment,
      $.expression_statement,
      $.attribute,
    ),
    _flow_statement: ($) => choice(
      prec(1, $.if_expression),
      prec(1, $.match_expression),
      $.while_statement,
      $.for_statement,
      $.loop_statement,
      $.repeat_statement,
      $.labeled_statement,
      $.region_statement,
      $.scope_statement,
      $.unsafe_block,
      $.platform_block,
      $.break_statement,
      $.continue_statement,
      $.return_statement,
      $.throw_statement,
      $.prove_statement,
    ),
    expression_statement: ($) => $._expression,

    variable_declaration: ($) => prec.right(seq(
      optional($.visibility),
      repeat($.modifier),
      $._binding,
    )),
    local_declaration: ($) => $._binding,
    _binding: ($) => prec.right(seq(
      choice(seq('let', optional('const'), optional($.mutable_specifier)), 'const'),
      repeat(choice('unique', seq('pin', alias($._paren_open, '('), choice($.identifier, $.integer), ')'))),
      choice(
        seq(
          field('pattern', choice($._name, $.tuple_pattern, $.struct_pattern)),
          optional(choice(
            seq(':', field('type', $._type), optional(seq('=', field('value', $._expression)))),
            seq('=', field('value', $._expression), optional(seq('else', field('alternative', $.block)))),
          )),
        ),
        seq(
          field('pattern', $.variant_pattern),
          optional(seq(':', field('type', $._type))),
          '=', field('value', $._expression), 'else', field('alternative', $.block),
        ),
      ),
    )),
    nested_function: ($) => seq('fn', $._signature, optional($._function_clauses), field('body', $.block)),

    _pattern: ($) => choice($._name, $.tuple_pattern, $.struct_pattern, $.variant_pattern),
    tuple_pattern: ($) => seq(choice('(', alias($._paren_open, '(')), commaSep1($._pattern), ')'),
    pattern_path: ($) => prec.left(seq(
      $.identifier,
      optional(alias($._generic_arguments, $.type_arguments)),
      repeat(seq('.', $.identifier)),
    )),
    _generic_arguments: ($) => seq(choice('<', alias($._type_args_open, '<')), commaSep1($._type), '>'),
    struct_pattern: ($) => seq(
      $.pattern_path, '{',
      commaSep(choice(
        seq($.identifier, optional(seq(':', $._pattern))),
        '..',
      )),
      '}',
    ),
    variant_pattern: ($) => seq(
      $.pattern_path,
      choice('(', alias($._paren_open, '(')),
      commaSep(choice($._pattern, $.integer, $.string, $.char, $.boolean, $.none)), ')',
    ),

    assignment: ($) => prec.right(seq(
      field('left', $._expression),
      field('operator', choice('=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=')),
      field('right', $._expression),
    )),

    if_expression: ($) => prec.right(seq(
      'if',
      choice(field('condition', $._head), $.let_condition),
      field('consequence', $.block),
      optional(seq('else', field('alternative', choice($.block, $.if_expression)))),
    )),
    let_condition: ($) => seq(
      'let', optional($.mutable_specifier), $._let_guard, field('pattern', $._pattern), '=', field('value', $._head),
    ),

    match_expression: ($) => seq(
      'match', field('value', $._head), '{', repeat(choice($.match_arm, $.attribute)), '}',
    ),
    match_arm: ($) => prec.right(seq(
      field('pattern', choice($._expression, $.range, $.struct_pattern)),
      optional(seq('if', field('guard', $._expression))),
      '=>',
      field('body', optional(choice($.block, $._flow_statement, $.assignment, $._expression))),
      optional(','),
    )),

    while_statement: ($) => seq(
      'while', choice(field('condition', $._head), $.let_condition),
      optional($._loop_clauses), field('body', $.block),
    ),
    for_statement: ($) => seq(
      'for',
      choice(
        $._for_header,
        seq(choice('(', alias($._paren_open, '(')), $._for_header, ')'),
      ),
      optional($._loop_clauses),
      field('body', $.block),
    ),
    _for_header: ($) => seq(
      field('pattern', choice($.identifier, $.tuple_pattern)), 'in',
      choice(
        field('value', $._head),
        seq(field('value', alias($._head_range, $.range)), optional(seq('step', field('step', $._head)))),
      ),
    ),
    _head_range: ($) => seq($._head, choice('..', '..<'), $._head),
    loop_statement: ($) => seq('loop', optional($._loop_clauses), field('body', $.block)),
    repeat_statement: ($) => prec.dynamic(1, seq(
      'repeat', alias($._paren_open, '('), field('count', $._expression), ')', field('body', $.block),
    )),
    labeled_statement: ($) => seq(
      field('label', $._name), token.immediate('@'),
      choice($.for_statement, $.while_statement, $.loop_statement, $.repeat_statement),
    ),
    region_statement: ($) => seq(
      'region', field('name', $.identifier),
      optional(seq('pin', alias($._paren_open, '('), $.integer, ')')),
      field('body', $.block),
    ),
    scope_statement: ($) => prec.dynamic(1, seq(
      'scope', optional(seq(alias($._paren_open, '('), $.identifier, ')')), field('body', $.block),
    )),
    unsafe_block: ($) => prec.dynamic(1, seq('unsafe', field('body', $.block))),
    platform_block: ($) => prec.dynamic(1, seq(field('platform', $.platform), field('body', $.block))),

    break_statement: ($) => prec.right(seq('break', optional(alias($.jump_label, $.identifier)))),
    continue_statement: ($) => prec.right(seq('continue', optional(alias($.jump_label, $.identifier)))),
    jump_label: (_) => token.immediate(/@[A-Za-z_]\w*/),
    return_statement: ($) => prec.right(seq('return', optional($._expression))),
    prove_statement: ($) => prec.dynamic(1, seq('prove', $._expression)),
    throw_statement: ($) => prec.right(seq('throw', optional($._expression))),

    // -------------------------------------------------------------------------
    // Expressions
    // -------------------------------------------------------------------------

    _expression: ($) => choice(
      $._primary,
      $.binary_expression,
      $.unary_expression,
      $.cast_expression,
      $.call_expression,
      $.member_expression,
      $.index_expression,
      $.try_expression,
      $.trailing_closure_call,
      $.struct_literal,
      $.generic_expression,
      $.quantifier_expression,
      $.prefix_expression,
    ),
    /** An expression a `{` may follow as a body. */
    _head: ($) => choice(
      $._primary,
      alias($._head_binary, $.binary_expression),
      alias($._head_unary, $.unary_expression),
      alias($._head_cast, $.cast_expression),
      alias($._head_call, $.call_expression),
      alias($._head_member, $.member_expression),
      alias($._head_index, $.index_expression),
      alias($._head_try, $.try_expression),
      alias($._head_generic, $.generic_expression),
      alias($._head_quantifier, $.quantifier_expression),
      alias($._head_prefix, $.prefix_expression),
    ),

    binary_expression: ($) => expressionRules($, $._expression).binary,
    unary_expression: ($) => expressionRules($, $._expression).unary,
    cast_expression: ($) => expressionRules($, $._expression).cast,
    call_expression: ($) => expressionRules($, $._expression).call,
    member_expression: ($) => expressionRules($, $._expression).member,
    index_expression: ($) => expressionRules($, $._expression).index,
    try_expression: ($) => expressionRules($, $._expression).try,
    _head_binary: ($) => expressionRules($, $._head).binary,
    _head_unary: ($) => expressionRules($, $._head).unary,
    _head_cast: ($) => expressionRules($, $._head).cast,
    _head_call: ($) => expressionRules($, $._head).call,
    _head_member: ($) => expressionRules($, $._head).member,
    _head_index: ($) => expressionRules($, $._head).index,
    _head_try: ($) => expressionRules($, $._head).try,

    generic_expression: ($) => prec(PREC.postfix, seq(
      field('name', $._name), field('arguments', alias($._call_type_arguments, $.type_arguments)),
    )),
    _head_generic: ($) => prec(PREC.postfix, seq(
      field('name', $._name), field('arguments', alias($._call_type_arguments, $.type_arguments)),
    )),
    _call_type_arguments: ($) => seq(alias($._type_args_open, '<'), commaSep1(choice($._type, $.mutable_type, $.volatile_type, $.integer)), '>'),

    arguments: ($) => seq(alias($._paren_open, '('), commaSep($._argument), ')'),
    _argument: ($) => choice($._expression, $.named_argument, $.spread),
    named_argument: ($) => seq(field('name', $._name), '=', field('value', choice($._expression, $.closure_block))),
    spread: ($) => seq('...', $._expression),
    closure_block: ($) => seq('{', repeat1($._statement), '}'),

    // `items.map { x * 2 }`, `f(a) { ... }`
    trailing_closure_call: ($) => prec.dynamic(-1, prec(PREC.postfix, seq(
      field('function', choice($._name, $.member_expression, $.call_expression, $.generic_expression)),
      field('closure', alias($.block, $.closure_block)),
    ))),

    struct_literal: ($) => prec(PREC.postfix, seq(
      field('name', choice($._name, $.member_expression, $.generic_expression)),
      field('body', $.field_initializer_list),
    )),
    field_initializer_list: ($) => seq('{', commaSep1(choice($.field_initializer, $.base_initializer)), '}'),
    field_initializer: ($) => seq(field('name', $._name), ':', field('value', $._expression)),
    base_initializer: ($) => seq('..', $._expression),

    range: ($) => prec.right(seq($._expression, choice('..', '..<'), $._expression)),

    _primary: ($) => choice(
      $._name,
      $.integer,
      $.float,
      $.string,
      $.char,
      $.boolean,
      $.none,
      $.default_value,
      $.parenthesized_expression,
      $.tuple_expression,
      $.array_literal,
      $.map_literal,
      $.closure_expression,
      $.tagged_expression,
      $.if_expression,
      $.match_expression,
    ),

    parenthesized_expression: ($) => seq('(', $._expression, ')'),
    tuple_expression: ($) => seq('(', tupleOf($._expression), ')'),
    array_literal: ($) => seq('[', commaSep($._expression), optional(seq(';', $._expression)), ']'),
    map_literal: ($) => prec(-1, seq('{', commaSep($.map_entry), '}')),
    map_entry: ($) => seq(field('key', $._expression), ':', field('value', $._expression)),

    closure_expression: ($) => prec.right(seq(
      choice(
        '||',
        seq('|', commaSep($.parameter), '|'),
      ),
      field('body', choice(alias($.block, $.closure_block), $._expression)),
    )),

    // `@Composable { ... }`, `@deprecated 0`
    tagged_expression: ($) => prec.right(PREC.unary, seq(
      repeat1($.attribute), choice(alias($.block, $.closure_block), $.integer, $.string, $.identifier, $.call_expression),
    )),

    quantifier_expression: ($) => prec.right(seq(
      choice('forall', 'exists'), field('variable', $.identifier), 'in',
      field('range', $.range), ':', field('body', $._expression),
    )),

    // In a clause the block that follows is the body, so the condition is a `_head`.
    _head_quantifier: ($) => prec.right(seq(
      choice('forall', 'exists'), field('variable', $.identifier), 'in',
      field('range', alias($._head_range, $.range)), ':', field('body', $._head),
    )),

    // `spawn f()`, `spawn { ... }`, `await task`, `join task`
    prefix_expression: ($) => prec.right(PREC.unary, seq(
      field('operator', choice('spawn', 'await', 'join')),
      field('value', choice($._operand, alias($.block, $.closure_block))),
    )),

    _head_prefix: ($) => prec.right(PREC.unary, seq(
      field('operator', choice('spawn', 'await', 'join')),
      field('value', choice($._operand, alias($.block, $.closure_block))),
    )),

    // What `spawn`, `join` and `await` take: a name and what follows it. Nothing that
    // starts with an operator, so `join - 1` subtracts from a variable called `join`.
    _operand: ($) => choice(
      $._name,
      alias($._operand_call, $.call_expression),
      alias($._operand_member, $.member_expression),
      alias($._operand_index, $.index_expression),
      alias($._operand_try, $.try_expression),
      $.generic_expression,
    ),
    _operand_call: ($) => expressionRules($, $._operand).call,
    _operand_member: ($) => expressionRules($, $._operand).member,
    _operand_index: ($) => expressionRules($, $._operand).index,
    _operand_try: ($) => expressionRules($, $._operand).try,

    tuple_index: (_) => /[0-9]/,
    boolean: (_) => choice('true', 'false'),
    none: (_) => 'none',
    default_value: (_) => 'default',

    char: (_) => token(seq("'", choice(/[^'\\\n]/, /\\x[0-9a-fA-F]{2}/, /\\./), "'")),

    // Content comes from the scanner, so that `//` and `/*` inside a string stay text.
    string: ($) => choice(
      seq('"', repeat(choice(
        alias($._string_text, $.string_content),
        $.escape_sequence,
        $.interpolation,
      )), token.immediate('"')),
      seq('"""', repeat(choice(alias($._triple_text, $.string_content), $.interpolation)),
        token.immediate('"""')),
    ),
    escape_sequence: (_) => token.immediate(prec(1, choice(/\\x[0-9a-fA-F]{2}/, /\\u\{0*([1-9a-fA-F][0-9a-fA-F]{0,2}|[1-9a-cA-CefEF][0-9a-fA-F]{3}|[dD][0-7][0-9a-fA-F]{2}|[1-9a-fA-F][0-9a-fA-F]{4}|10[0-9a-fA-F]{4})\}/, /\\[^\nxu]/))),
    interpolation: ($) => seq(token.immediate(prec(2, '${')), $._expression, '}'),
  },
});
