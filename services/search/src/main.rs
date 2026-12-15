use std::{env, net::SocketAddr, path::PathBuf};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = env::args().skip(1).collect();
    if !(2..=3).contains(&args.len()) {
        return Err("Usage: folio-search INDEX_DIR RAW_ROOT [LISTEN_ADDR]".into());
    }
    let index = PathBuf::from(&args[0]);
    let raw = PathBuf::from(&args[1]);
    let address: SocketAddr = args
        .get(2)
        .map(String::as_str)
        .unwrap_or("127.0.0.1:3010")
        .parse()?;
    let app = folio_search::router(&index, &raw)?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("Search service listening on {}", listener.local_addr()?);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
