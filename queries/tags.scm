(function_declaration name: (identifier) @name) @definition.function
(function_signature name: (identifier) @name) @definition.method
(extern_function name: (identifier) @name) @definition.function
(struct_declaration name: (identifier) @name) @definition.class
(enum_declaration name: (identifier) @name) @definition.class
(codeset_declaration name: (identifier) @name) @definition.class
(type_alias name: (identifier) @name) @definition.type
(trait_declaration name: (identifier) @name) @definition.interface

(call_expression function: (identifier) @name) @reference.call
(call_expression function: (member_expression member: (identifier) @name)) @reference.call
(call_expression function: (generic_expression name: (identifier) @name)) @reference.call
(trailing_closure_call function: (identifier) @name) @reference.call
(impl_declaration trait: (type_identifier) @name) @reference.implementation
