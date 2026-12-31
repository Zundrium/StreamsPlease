use std::{
    future::poll_fn,
    io,
    net::{IpAddr, SocketAddr},
    task::{Context, Poll},
};

use smoltcp::{
    socket::dns::{GetQueryResultError, QueryHandle, Socket},
    wire::DnsQueryType,
};

use super::tunnel::{Stack, Tunnel};

struct Query<'a> {
    tunnel: &'a Tunnel,
    handle: Option<QueryHandle>,
}

fn not_found() -> io::Error {
    io::ErrorKind::HostUnreachable.into()
}

impl Tunnel {
    pub(super) async fn resolve(&self, host: &str, port: u16) -> io::Result<SocketAddr> {
        if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
            return Ok((ip, port).into());
        }
        let handle = self.lock().start_query(host)?;
        let mut query = Query {
            tunnel: self,
            handle: Some(handle),
        };
        self.wake();
        let ip = poll_fn(|cx| query.poll(cx)).await?;
        Ok((ip, port).into())
    }
}

impl Stack {
    fn dns(&mut self) -> &mut Socket<'static> {
        self.sockets.get_mut(self.dns)
    }

    fn start_query(&mut self, host: &str) -> io::Result<QueryHandle> {
        let socket = self.sockets.get_mut::<Socket>(self.dns);
        socket
            .start_query(self.interface.context(), host, DnsQueryType::A)
            .map_err(|_| not_found())
    }
}

impl Query<'_> {
    fn poll(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<IpAddr>> {
        let Some(handle) = self.handle else {
            return Poll::Ready(Err(not_found()));
        };
        let mut stack = self.tunnel.lock();
        let socket = stack.dns();
        let result = socket.get_query_result(handle);
        if matches!(result, Err(GetQueryResultError::Pending)) {
            socket.register_query_waker(handle, cx.waker());
            return Poll::Pending;
        }
        self.handle = None;
        let found = result.ok().and_then(|list| list.first().copied());
        Poll::Ready(found.map(IpAddr::from).ok_or_else(not_found))
    }
}

impl Drop for Query<'_> {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            let mut stack = self.tunnel.lock();
            stack.dns().cancel_query(handle);
        }
    }
}
