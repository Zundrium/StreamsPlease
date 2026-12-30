use super::*;
use crate::room::{
    invite::{encode_invite, new_ticket},
    protocol::{EventSink, Timing, ALPN},
    tests::{loopback_endpoint, relay_address},
    GuestSession, HostSession,
};
use iroh::SecretKey;
use std::sync::Arc;

fn pass(invite: String) -> Pass {
    Pass {
        name: "Alice".into(),
        invite,
    }
}

fn sender() -> (PublicKey, SocketAddr) {
    (
        SecretKey::generate().public(),
        "192.168.10.3:51242".parse().unwrap(),
    )
}

#[test]
fn raw_passes_are_bound_to_the_authenticated_sender() {
    let (id, addr) = sender();
    let ticket = new_ticket();
    let invite = pass(ticket.clone()).invite(id, addr).unwrap();
    assert_eq!(invite.ticket, ticket);
    assert_eq!(invite.addr, EndpointAddr::new(id).with_ip_addr(addr));
}

#[test]
fn only_the_host_can_add_a_local_route_to_its_own_invite() {
    let (id, addr) = sender();
    let other = SecretKey::generate().public();
    let relay = relay_address(id);
    let pass = pass(encode_invite(&relay, &new_ticket()).unwrap());
    assert_eq!(pass.invite(other, addr).unwrap().addr, relay);
    let expected = relay.with_ip_addr(addr);
    assert_eq!(pass.invite(id, addr).unwrap().addr, expected);
}

#[test]
fn invalid_local_passes_never_start_a_room_join() {
    let (id, addr) = sender();
    assert!(pass("invalid".repeat(90)).invite(id, addr).is_none());
    assert!(pass("sptv1:invalid".into()).invite(id, addr).is_none());
    let mut pass = pass(new_ticket());
    pass.name = "No\nlines".into();
    assert!(pass.invite(id, addr).is_none());
}

async fn host(events: EventSink) -> Session {
    let endpoint = loopback_endpoint(vec![ALPN.to_vec()]).await;
    let room = HostSession::serve(
        endpoint,
        String::new(),
        "Host",
        events,
        Timing::default(),
        None,
    );
    Session::Host(room)
}

fn local_invite(host: &Session) -> RoomInvite {
    assert!(host.device_invite().is_err());
    let sender = host.endpoint();
    let pass = Pass::new("Alice", host).unwrap();
    pass.invite(sender.id(), sender.bound_sockets()[0]).unwrap()
}

#[tokio::test]
async fn a_tv_can_join_the_hosts_seat_with_both_relays_disabled() {
    let events: EventSink = Arc::new(|_| true);
    let host = host(events.clone()).await;
    let invite = local_invite(&host);
    let tv = loopback_endpoint(Vec::new()).await;
    let joined = GuestSession::connect(tv, invite, "Alice", events, Timing::default());
    let (guest, result) = timeout(Duration::from_secs(8), joined)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(result.self_id, 0);
    guest.close().await;
    host.close().await;
}
