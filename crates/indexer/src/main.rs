use std::{env, path::Path};
fn main() {
    let args: Vec<_> = env::args().skip(1).collect();
    if args.len() != 4 {
        eprintln!("Usage: folio-indexer MANIFEST CORPUS RAW_ROOT NEW_INDEX_DIR");
        std::process::exit(2);
    }
    if let Err(error) = folio_indexer::build(
        Path::new(&args[0]),
        Path::new(&args[1]),
        Path::new(&args[2]),
        Path::new(&args[3]),
    ) {
        eprintln!("Index build failed: {error}");
        std::process::exit(1);
    }
}
