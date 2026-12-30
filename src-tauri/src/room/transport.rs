use std::time::Duration;

use iroh::endpoint::{Connection, RecvStream, SendStream};
use serde::{de::DeserializeOwned, Serialize};
use tokio::{sync::mpsc, time::timeout};

use super::protocol::{read_frame, write_frame, RoomEvent, Route};

pub(crate) struct Stream {
    pub connection: Connection,
    pub send: SendStream,
    pub recv: RecvStream,
}

impl Stream {
    pub fn new(connection: Connection, send: SendStream, recv: RecvStream) -> Self {
        Self {
            connection,
            send,
            recv,
        }
    }

    pub async fn open(connection: Connection) -> Option<Self> {
        let (send, recv) = connection.open_bi().await.ok()?;
        Some(Self::new(connection, send, recv))
    }

    pub(super) fn start<T>(
        self,
        queue: mpsc::Receiver<T>,
        farewell: Duration,
        is_farewell: fn(&T) -> bool,
    ) -> Reader
    where
        T: Serialize + Send + Sync + 'static,
    {
        let writer = Writer::new(self.connection.clone(), self.send, farewell);
        tokio::spawn(writer.run(queue, is_farewell));
        Reader::new(self.connection, self.recv)
    }
}

struct Writer {
    connection: Connection,
    send: SendStream,
    farewell: Duration,
}

impl Writer {
    fn new(connection: Connection, send: SendStream, farewell: Duration) -> Self {
        Self {
            connection,
            send,
            farewell,
        }
    }

    async fn run<T: Serialize>(mut self, mut queue: mpsc::Receiver<T>, last: fn(&T) -> bool) {
        while let Some(message) = queue.recv().await {
            if write_frame(&mut self.send, &message).await.is_err() {
                break;
            }
            if last(&message) {
                say_farewell(&self.connection, &mut self.send, self.farewell).await;
                break;
            }
        }
        self.connection.close(0u32.into(), b"closed");
    }
}

pub(super) struct Reader {
    pub connection: Connection,
    recv: RecvStream,
    route: Option<Route>,
}

impl Reader {
    fn new(connection: Connection, recv: RecvStream) -> Self {
        Self {
            connection,
            recv,
            route: None,
        }
    }

    pub async fn next<T: DeserializeOwned>(&mut self, silence: Duration) -> Option<T> {
        timeout(silence, read_frame(&mut self.recv))
            .await
            .ok()?
            .ok()
    }

    pub fn route_changed(&mut self, id: u32) -> Option<RoomEvent> {
        let route = selected_route(&self.connection)?;
        if self.route == Some(route) {
            return None;
        }
        self.route = Some(route);
        Some(RoomEvent::Route { id, route })
    }
}

fn selected_route(connection: &Connection) -> Option<Route> {
    let paths = connection.paths();
    let selected = paths.iter().find(|path| path.is_selected())?;
    if selected.is_ip() {
        Some(Route::Direct)
    } else if selected.is_relay() {
        Some(Route::Relay)
    } else {
        None
    }
}

pub(super) async fn say_farewell(
    connection: &Connection,
    send: &mut SendStream,
    farewell: Duration,
) {
    let _ = send.finish();
    let _ = timeout(farewell, connection.closed()).await;
}
