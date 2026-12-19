//! File outlines for "interiors": tree-sitter parses a file and we keep its classes, functions
//! and the like as rooms, with the methods of a class nested inside it.
//!
//! Each language is a small table of syntax-node kinds. Nodes that aren't symbols are walked
//! through (so `export`, decorators, namespaces and class bodies are transparent), but a
//! function's body is never entered: local helpers and closures aren't rooms.

use crate::types::{CodeSymbol, FileSymbols, SymbolKind};
use anyhow::Result;
use std::path::Path;
use tree_sitter::{Language, Node, Parser};

/// Bigger files are left unparsed (they're almost always generated).
const MAX_BYTES: usize = 2 * 1024 * 1024;
/// A file with more symbols than this keeps only the first ones.
const MAX_SYMBOLS: usize = 3000;
/// Rooms, rooms inside rooms, and one level more (a class in a namespace in a module).
const MAX_DEPTH: usize = 3;
const MAX_NAME: usize = 80;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Lang {
    Rust,
    TypeScript,
    Tsx,
    JavaScript,
    Python,
    Go,
    Java,
    C,
    Cpp,
    CSharp,
    Ruby,
}

impl Lang {
    fn from_path(path: &str) -> Option<Lang> {
        let file = path.rsplit('/').next().unwrap_or(path);
        let (_, ext) = file.rsplit_once('.')?;
        Some(match ext.to_ascii_lowercase().as_str() {
            "rs" => Lang::Rust,
            "ts" | "mts" | "cts" => Lang::TypeScript,
            "tsx" => Lang::Tsx,
            "js" | "mjs" | "cjs" | "jsx" => Lang::JavaScript,
            "py" | "pyi" | "pyw" => Lang::Python,
            "go" => Lang::Go,
            "java" => Lang::Java,
            "c" => Lang::C,
            // Headers are parsed as C++, which reads plain C headers fine too.
            "h" | "cc" | "cpp" | "cxx" | "c++" | "hh" | "hpp" | "hxx" | "h++" | "ipp" | "inl" => Lang::Cpp,
            "cs" => Lang::CSharp,
            "rb" | "rake" | "gemspec" => Lang::Ruby,
            _ => return None,
        })
    }

    fn name(self) -> &'static str {
        match self {
            Lang::Rust => "Rust",
            Lang::TypeScript => "TypeScript",
            Lang::Tsx => "TSX",
            Lang::JavaScript => "JavaScript",
            Lang::Python => "Python",
            Lang::Go => "Go",
            Lang::Java => "Java",
            Lang::C => "C",
            Lang::Cpp => "C++",
            Lang::CSharp => "C#",
            Lang::Ruby => "Ruby",
        }
    }

    fn grammar(self) -> Language {
        match self {
            Lang::Rust => tree_sitter_rust::LANGUAGE.into(),
            Lang::TypeScript => tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
            Lang::Tsx => tree_sitter_typescript::LANGUAGE_TSX.into(),
            Lang::JavaScript => tree_sitter_javascript::LANGUAGE.into(),
            Lang::Python => tree_sitter_python::LANGUAGE.into(),
            Lang::Go => tree_sitter_go::LANGUAGE.into(),
            Lang::Java => tree_sitter_java::LANGUAGE.into(),
            Lang::C => tree_sitter_c::LANGUAGE.into(),
            Lang::Cpp => tree_sitter_cpp::LANGUAGE.into(),
            Lang::CSharp => tree_sitter_c_sharp::LANGUAGE.into(),
            Lang::Ruby => tree_sitter_ruby::LANGUAGE.into(),
        }
    }

    fn is_js(self) -> bool {
        matches!(self, Lang::TypeScript | Lang::Tsx | Lang::JavaScript)
    }
}

/// What to do with a syntax node.
enum Visit {
    /// A room. `contains`: look inside it for nested rooms (a class's methods).
    Symbol { kind: SymbolKind, name: String, contains: bool },
    /// Not a room itself, but wraps one and its first line belongs to it (`export`, decorators).
    Wrapper,
    /// Not a room: look inside for rooms at the same level.
    Through,
    /// Nothing in here is a room.
    Skip,
}

struct Ctx<'a> {
    src: &'a [u8],
    lang: Lang,
    count: usize,
}

impl Ctx<'_> {
    fn text(&self, n: Node) -> String {
        let t = n.utf8_text(self.src).unwrap_or("");
        let one: String = t.split_whitespace().collect::<Vec<_>>().join(" ");
        if one.chars().count() > MAX_NAME {
            one.chars().take(MAX_NAME - 1).collect::<String>() + "…"
        } else {
            one
        }
    }

    fn field_text(&self, n: Node, field: &str) -> Option<String> {
        n.child_by_field_name(field).map(|c| self.text(c)).filter(|s| !s.is_empty())
    }

    fn named(&self, n: Node, kind: SymbolKind, contains: bool) -> Visit {
        match self.field_text(n, "name") {
            Some(name) => Visit::Symbol { kind, name, contains },
            None => Visit::Through,
        }
    }

    /// The name inside a C/C++ declarator: `*foo(int)` → `foo`, `Foo::bar() const` → `Foo::bar`.
    fn declarator_name(&self, n: Node) -> Option<String> {
        let mut cur = n;
        for _ in 0..10 {
            match cur.kind() {
                "identifier" | "field_identifier" | "type_identifier" | "destructor_name" | "operator_name" | "qualified_identifier"
                | "template_function" | "template_method" => return Some(self.text(cur)),
                _ => {}
            }
            cur = cur.child_by_field_name("declarator").or_else(|| cur.named_child(0))?;
        }
        None
    }

    fn is_function_value(n: Option<Node>) -> bool {
        n.is_some_and(|v| matches!(v.kind(), "arrow_function" | "function_expression" | "function" | "generator_function"))
    }

    fn classify(&self, n: Node, depth: usize) -> Visit {
        use SymbolKind as K;
        let kind = n.kind();
        if n.is_extra() || kind == "comment" {
            return Visit::Skip;
        }
        match self.lang {
            Lang::Rust => match kind {
                "function_item" => self.named(n, K::Function, false),
                "function_signature_item" => self.named(n, K::Method, false),
                "struct_item" | "union_item" => self.named(n, K::Struct, false),
                "enum_item" => self.named(n, K::Enum, false),
                "trait_item" => self.named(n, K::Interface, true),
                "type_item" => self.named(n, K::Type, false),
                "const_item" | "static_item" => self.named(n, K::Constant, false),
                "macro_definition" => match self.field_text(n, "name") {
                    Some(name) => Visit::Symbol { kind: K::Function, name: format!("{name}!"), contains: false },
                    None => Visit::Skip,
                },
                "mod_item" if n.child_by_field_name("body").is_some() => self.named(n, K::Module, true),
                "impl_item" => {
                    let ty = self.field_text(n, "type").unwrap_or_default();
                    let name = match self.field_text(n, "trait") {
                        Some(tr) => format!("impl {tr} for {ty}"),
                        None => format!("impl {ty}"),
                    };
                    Visit::Symbol { kind: K::Impl, name, contains: true }
                }
                "source_file" | "declaration_list" => Visit::Through,
                _ => Visit::Skip,
            },
            l if l.is_js() => match kind {
                "function_declaration" | "generator_function_declaration" => self.named(n, K::Function, false),
                "class_declaration" | "abstract_class_declaration" => self.named(n, K::Class, true),
                "method_definition" | "abstract_method_signature" => self.named(n, K::Method, false),
                "interface_declaration" => self.named(n, K::Interface, false),
                "type_alias_declaration" => self.named(n, K::Type, false),
                "enum_declaration" => self.named(n, K::Enum, false),
                "internal_module" | "module" => self.named(n, K::Module, true),
                "public_field_definition" | "field_definition" => {
                    if !Self::is_function_value(n.child_by_field_name("value")) {
                        return Visit::Skip;
                    }
                    match self.field_text(n, "name").or_else(|| self.field_text(n, "property")) {
                        Some(name) => Visit::Symbol { kind: K::Method, name, contains: false },
                        None => Visit::Skip,
                    }
                }
                "variable_declarator" => {
                    let Some(name) = n.child_by_field_name("name").filter(|c| c.kind() == "identifier").map(|c| self.text(c)) else {
                        return Visit::Skip;
                    };
                    let value = n.child_by_field_name("value");
                    if Self::is_function_value(value) {
                        Visit::Symbol { kind: K::Function, name, contains: false }
                    } else if value.is_some_and(|v| v.kind() == "class") {
                        Visit::Symbol { kind: K::Class, name, contains: true }
                    } else if depth == 0 && n.end_position().row >= n.start_position().row + 3 {
                        // Big top-level tables and configs are worth a room; `const x = 1` isn't.
                        Visit::Symbol { kind: K::Constant, name, contains: false }
                    } else {
                        Visit::Skip
                    }
                }
                "export_statement" | "ambient_declaration" => Visit::Wrapper,
                "program" | "class_body" | "statement_block" | "lexical_declaration" | "variable_declaration" | "class" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::Python => match kind {
                "function_definition" => self.named(n, K::Function, false),
                "class_definition" => self.named(n, K::Class, true),
                "decorated_definition" => Visit::Wrapper,
                "module" | "block" | "if_statement" | "try_statement" | "else_clause" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::Go => match kind {
                "function_declaration" => self.named(n, K::Function, false),
                "method_declaration" => {
                    let Some(name) = self.field_text(n, "name") else { return Visit::Skip };
                    let recv = n
                        .child_by_field_name("receiver")
                        .and_then(|r| r.named_child(0))
                        .and_then(|p| p.child_by_field_name("type"))
                        .map(|t| self.text(t))
                        .map(|t| t.trim_start_matches('*').split('[').next().unwrap_or("").to_string())
                        .filter(|t| !t.is_empty());
                    let name = match recv {
                        Some(r) => format!("{r}.{name}"),
                        None => name,
                    };
                    Visit::Symbol { kind: K::Method, name, contains: false }
                }
                "type_spec" | "type_alias" => {
                    let k = match n.child_by_field_name("type").map(|t| t.kind()) {
                        Some("struct_type") => K::Struct,
                        Some("interface_type") => K::Interface,
                        _ => K::Type,
                    };
                    self.named(n, k, false)
                }
                "source_file" | "type_declaration" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::Java => match kind {
                "class_declaration" | "record_declaration" => self.named(n, K::Class, true),
                "interface_declaration" | "annotation_type_declaration" => self.named(n, K::Interface, true),
                "enum_declaration" => self.named(n, K::Enum, true),
                "method_declaration" | "constructor_declaration" | "compact_constructor_declaration" => self.named(n, K::Method, false),
                "program" | "class_body" | "interface_body" | "enum_body" | "enum_body_declarations" | "annotation_type_body" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::C | Lang::Cpp => match kind {
                "function_definition" => match n.child_by_field_name("declarator").and_then(|d| self.declarator_name(d)) {
                    Some(name) => Visit::Symbol { kind: K::Function, name, contains: false },
                    None => Visit::Skip,
                },
                // A method declared in a class (its body is elsewhere).
                "field_declaration" if depth > 0 => {
                    let d = n.child_by_field_name("declarator");
                    if d.is_some_and(|d| d.kind() == "function_declarator") {
                        match d.and_then(|d| self.declarator_name(d)) {
                            Some(name) => Visit::Symbol { kind: K::Method, name, contains: false },
                            None => Visit::Skip,
                        }
                    } else {
                        Visit::Skip
                    }
                }
                "struct_specifier" | "union_specifier" | "class_specifier" | "enum_specifier" if n.child_by_field_name("body").is_some() => {
                    let k = match kind {
                        "class_specifier" => K::Class,
                        "enum_specifier" => K::Enum,
                        _ => K::Struct,
                    };
                    self.named(n, k, k != K::Enum)
                }
                // `typedef struct { … } Name;`
                "type_definition" => {
                    let ty = n.child_by_field_name("type");
                    let anon = ty.filter(|t| t.child_by_field_name("body").is_some() && t.child_by_field_name("name").is_none());
                    match (anon, n.child_by_field_name("declarator").and_then(|d| self.declarator_name(d))) {
                        (Some(t), Some(name)) => {
                            let k = if t.kind() == "enum_specifier" { K::Enum } else { K::Struct };
                            Visit::Symbol { kind: k, name, contains: k != K::Enum }
                        }
                        _ => Visit::Through,
                    }
                }
                "namespace_definition" => {
                    let name = self.field_text(n, "name").unwrap_or_else(|| "(anonymous namespace)".into());
                    Visit::Symbol { kind: K::Module, name, contains: true }
                }
                "template_declaration" => Visit::Wrapper,
                "translation_unit" | "declaration_list" | "field_declaration_list" | "linkage_specification" | "preproc_if" | "preproc_ifdef"
                | "preproc_else" | "preproc_elif" | "access_specifier" | "declaration" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::CSharp => match kind {
                "class_declaration" | "record_declaration" => self.named(n, K::Class, true),
                "struct_declaration" | "record_struct_declaration" => self.named(n, K::Struct, true),
                "interface_declaration" => self.named(n, K::Interface, true),
                "enum_declaration" => self.named(n, K::Enum, false),
                "method_declaration" | "constructor_declaration" | "destructor_declaration" | "local_function_statement" => {
                    self.named(n, K::Method, false)
                }
                "namespace_declaration" => self.named(n, K::Module, true),
                "compilation_unit" | "declaration_list" | "file_scoped_namespace_declaration" => Visit::Through,
                _ => Visit::Skip,
            },
            Lang::Ruby => match kind {
                "class" => self.named(n, K::Class, true),
                "module" => self.named(n, K::Module, true),
                "method" => self.named(n, K::Function, false),
                "singleton_method" => match self.field_text(n, "name") {
                    Some(name) => Visit::Symbol { kind: K::Method, name: format!("self.{name}"), contains: false },
                    None => Visit::Skip,
                },
                "program" | "body_statement" | "singleton_class" => Visit::Through,
                _ => Visit::Skip,
            },
            _ => Visit::Skip,
        }
    }

    /// Rooms directly inside `n` (`parent`: the room it belongs to, if any).
    fn collect(&mut self, n: Node, depth: usize, parent: Option<SymbolKind>) -> Vec<CodeSymbol> {
        let mut out = Vec::new();
        let mut cur = n.walk();
        let kids: Vec<Node> = n.named_children(&mut cur).collect();
        for c in kids {
            self.visit(c, depth, parent, &mut out);
        }
        out
    }

    fn visit(&mut self, n: Node, depth: usize, parent: Option<SymbolKind>, out: &mut Vec<CodeSymbol>) {
        if self.count >= MAX_SYMBOLS {
            return;
        }
        match self.classify(n, depth) {
            Visit::Symbol { kind, name, contains } => {
                self.count += 1;
                // A function inside a class is a method (Ruby modules hold methods too).
                let class_like = matches!(parent, Some(SymbolKind::Class | SymbolKind::Struct | SymbolKind::Interface | SymbolKind::Impl | SymbolKind::Enum))
                    || (self.lang == Lang::Ruby && parent == Some(SymbolKind::Module));
                let kind = if kind == SymbolKind::Function && class_like { SymbolKind::Method } else { kind };
                let children = if contains && depth + 1 < MAX_DEPTH { self.collect(n, depth + 1, Some(kind)) } else { Vec::new() };
                let (start_line, end_line) = lines_of(n);
                out.push(CodeSymbol { name, kind, start_line, end_line, children });
            }
            Visit::Wrapper => {
                let before = out.len();
                let (start, _) = lines_of(n);
                let mut cur = n.walk();
                let kids: Vec<Node> = n.named_children(&mut cur).collect();
                for c in kids {
                    self.visit(c, depth, parent, out);
                }
                // `export` / `@decorator` / `template<…>` lines belong to what they wrap.
                if let Some(first) = out.get_mut(before) {
                    first.start_line = first.start_line.min(start);
                }
            }
            Visit::Through => {
                let found = self.collect(n, depth, parent);
                out.extend(found);
            }
            Visit::Skip => {}
        }
    }
}

/// 1-based inclusive lines; a node ending at column 0 ends on the line before.
fn lines_of(n: Node) -> (u32, u32) {
    let s = n.start_position();
    let e = n.end_position();
    let end = if e.column == 0 && e.row > s.row { e.row } else { e.row + 1 };
    (s.row as u32 + 1, end as u32)
}

/// The outline of `text`, read from `path` (the extension picks the language).
pub fn outline(path: &str, text: &str) -> (Option<&'static str>, Vec<CodeSymbol>) {
    let Some(lang) = Lang::from_path(path) else { return (None, Vec::new()) };
    if text.len() > MAX_BYTES {
        return (Some(lang.name()), Vec::new());
    }
    let mut parser = Parser::new();
    if parser.set_language(&lang.grammar()).is_err() {
        return (None, Vec::new());
    }
    let Some(tree) = parser.parse(text, None) else { return (Some(lang.name()), Vec::new()) };
    let mut cx = Ctx { src: text.as_bytes(), lang, count: 0 };
    let symbols = cx.collect(tree.root_node(), 0, None);
    (Some(lang.name()), symbols)
}

/// The outline of a file in the working tree, or at commit `rev`.
pub fn get_symbols(root: &Path, path: &str, rev: Option<String>) -> Result<FileSymbols> {
    let content = crate::repo::actions::read_file(root, path, rev.clone())?;
    let text = content.text.unwrap_or_default();
    let lines = text.lines().count() as u32;
    let (language, symbols) = if content.binary || content.truncated { (None, Vec::new()) } else { outline(path, &text) };
    Ok(FileSymbols { path: content.path, rev, language: language.map(str::to_string), lines, symbols })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// "kind name start-end" per symbol, children indented.
    fn show(path: &str, text: &str) -> String {
        fn walk(s: &[CodeSymbol], depth: usize, out: &mut String) {
            for x in s {
                out.push_str(&format!("{}{:?} {} {}-{}\n", "  ".repeat(depth), x.kind, x.name, x.start_line, x.end_line));
                walk(&x.children, depth + 1, out);
            }
        }
        let mut out = String::new();
        walk(&outline(path, text).1, 0, &mut out);
        out
    }

    #[test]
    fn typescript_outline() {
        let src = r#"import { x } from "./x";

export class Cart {
  items: string[] = [];
  add(item: string) {
    this.items.push(item);
  }
  total = () => 0;
}

export function useCart() {
  function local() {}
  return local;
}

export const handler = async (req) => {
  return req;
};

const small = 1;

export const ROUTES = {
  home: "/",
  cart: "/cart",
};

interface Props { a: number }
type Id = string;
enum Color { Red, Green }
"#;
        assert_eq!(
            show("web/cart.ts", src),
            "Class Cart 3-9\n  Method add 5-7\n  Method total 8-8\nFunction useCart 11-14\nFunction handler 16-18\nConstant ROUTES 22-25\nInterface Props 27-27\nType Id 28-28\nEnum Color 29-29\n"
        );
    }

    #[test]
    fn tsx_and_javascript() {
        let src = "export default function App() {\n  return <div>hi</div>;\n}\n";
        assert_eq!(show("App.tsx", src), "Function App 1-3\n");
        assert_eq!(show("App.jsx", src), "Function App 1-3\n");
    }

    #[test]
    fn python_outline() {
        let src = "import os\n\n@dataclass\nclass Order:\n    id: int\n\n    def total(self):\n        def helper():\n            pass\n        return 0\n\n\ndef main():\n    pass\n";
        assert_eq!(show("app/orders.py", src), "Class Order 3-10\n  Method total 7-10\nFunction main 13-14\n");
    }

    #[test]
    fn rust_outline() {
        let src = "pub struct Bus;\n\nimpl Bus {\n    pub fn drive(&self) {}\n}\n\nimpl Default for Bus {\n    fn default() -> Self { Bus }\n}\n\ntrait Go {\n    fn go(&self);\n}\n\nmod tests {\n    fn t() {}\n}\n\nmacro_rules! m { () => {} }\n";
        assert_eq!(
            show("src/bus.rs", src),
            "Struct Bus 1-1\nImpl impl Bus 3-5\n  Method drive 4-4\nImpl impl Default for Bus 7-9\n  Method default 8-8\nInterface Go 11-13\n  Method go 12-12\nModule tests 15-17\n  Function t 16-16\nFunction m! 19-19\n"
        );
    }

    #[test]
    fn go_outline() {
        let src = "package server\n\ntype Server struct {\n\taddr string\n}\n\ntype Store interface {\n\tGet() string\n}\n\nfunc (s *Server) Start() error {\n\treturn nil\n}\n\nfunc main() {}\n";
        assert_eq!(show("server/main.go", src), "Struct Server 3-5\nInterface Store 7-9\nMethod Server.Start 11-13\nFunction main 15-15\n");
    }

    #[test]
    fn java_csharp_ruby_outline() {
        let java = "package a;\n\npublic class Shop {\n  public Shop() {}\n  void buy() {}\n  interface Pay { void pay(); }\n}\n";
        assert_eq!(show("Shop.java", java), "Class Shop 3-7\n  Method Shop 4-4\n  Method buy 5-5\n  Interface Pay 6-6\n    Method pay 6-6\n");
        let cs = "namespace Shop;\n\npublic class Cart\n{\n    public void Add() { }\n}\n";
        assert_eq!(show("Cart.cs", cs), "Class Cart 3-6\n  Method Add 5-5\n");
        let rb = "module Shop\n  class Cart\n    def add; end\n    def self.build; end\n  end\nend\n\ndef helper\nend\n";
        assert_eq!(show("lib/shop.rb", rb), "Module Shop 1-6\n  Class Cart 2-5\n    Method add 3-3\n    Method self.build 4-4\nFunction helper 8-9\n");
    }

    #[test]
    fn c_and_cpp_outline() {
        let c = "#include <stdio.h>\n\ntypedef struct {\n  int x;\n} Point;\n\nstatic int *make(int n) {\n  return 0;\n}\n";
        assert_eq!(show("p.c", c), "Struct Point 3-5\nFunction make 7-9\n");
        let cpp = "namespace geo {\ntemplate <typename T>\nclass Box {\n public:\n  void grow();\n  int area() const { return 0; }\n};\n}\n\nvoid geo::Box::grow() {}\n";
        assert_eq!(show("box.hpp", cpp), "Module geo 1-8\n  Class Box 2-7\n    Method grow 5-5\n    Method area 6-6\nFunction geo::Box::grow 10-10\n");
    }

    #[test]
    fn unknown_or_huge_files_have_no_rooms() {
        assert_eq!(outline("README.md", "# hi").0, None);
        assert_eq!(outline("Makefile", "all:").0, None);
        let (lang, syms) = outline("big.ts", &"x".repeat(MAX_BYTES + 1));
        assert_eq!((lang, syms.len()), (Some("TypeScript"), 0));
    }

    #[test]
    fn reads_from_the_working_tree_and_from_commits() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let git = |args: &[&str]| {
            std::process::Command::new("git").current_dir(root).args(args).output().unwrap();
        };
        git(&["init", "-q"]);
        git(&["config", "user.email", "t@t"]);
        git(&["config", "user.name", "t"]);
        std::fs::write(root.join("a.py"), "def one():\n    pass\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "one"]);
        std::fs::write(root.join("a.py"), "def one():\n    pass\n\ndef two():\n    pass\n").unwrap();
        let now = get_symbols(root, "a.py", None).unwrap();
        assert_eq!(now.symbols.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["one", "two"]);
        assert_eq!((now.language.as_deref(), now.lines), (Some("Python"), 5));
        let then = get_symbols(root, "a.py", Some("HEAD".into())).unwrap();
        assert_eq!(then.symbols.len(), 1);
    }
}
