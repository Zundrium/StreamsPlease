use std::{
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};

use reqwest::{Client, StatusCode};

use super::{bind_local, serve};
use crate::torrent::tests::offline_api;

async fn assert_read_only(addr: SocketAddr) {
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .build()
        .unwrap();
    let url = format!("http://{addr}/torrents");
    let list = client.get(&url).send().await.unwrap();
    assert_eq!(list.status(), StatusCode::OK);
    let add = client.post(&url).send().await.unwrap();
    assert_eq!(add.status(), StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn local_server_lists_torrents_but_rejects_mutations() {
    let root = tempfile::tempdir().unwrap();
    let api = offline_api(root.path()).await;
    let listener = bind_local().await.unwrap();
    let addr = listener.local_addr().unwrap();
    assert_eq!(addr.ip(), Ipv4Addr::LOCALHOST);
    assert_ne!(addr.port(), 0);
    let server = tokio::spawn(serve(api.clone(), listener));
    assert_read_only(addr).await;
    server.abort();
    api.session().stop().await;
}
