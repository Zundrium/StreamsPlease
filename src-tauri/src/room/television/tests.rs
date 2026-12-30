use super::*;
use crate::room::{
    invite::encode_invite,
    tests::{loopback_endpoint, relay_address},
};
use iroh::SecretKey;

fn address() -> EndpointAddr {
    relay_address(SecretKey::generate().public())
}

fn request() -> Request {
    Request {
        ticket: new_ticket(),
        invite: encode_invite(&address(), &new_ticket()).unwrap(),
        name: "Alice".into(),
    }
}

#[test]
fn tv_codes_only_use_trusted_relays_and_valid_tickets() {
    let addr = address();
    let ticket = new_ticket();
    let code = encode(&addr, &ticket).unwrap();
    let (target, key) = decode(&code).unwrap();
    assert_eq!(target, addr);
    assert_eq!(key, ticket);
    assert!(decode(&encode_invite(&addr, &ticket).unwrap()).is_err());
    assert!(decode(&encode(&addr, "bad").unwrap()).is_err());
    let foreign = format!("{PREFIX}{}@example.org#{ticket}", addr.id.to_z32());
    assert!(decode(&foreign).is_err());
    assert!(decode(&format!("{code}{}", "x".repeat(256))).is_err());
}

#[test]
fn only_the_matching_tv_ticket_can_deliver_a_valid_pass_and_name() {
    let mut message = request();
    let ticket = message.ticket.clone();
    assert!(message.validate(&new_ticket()).is_none());
    assert!(message.validate(&ticket).is_some());
    message.name.push('\n');
    assert!(message.validate(&ticket).is_none());
    message.name = "Alice".into();
    message.invite = encode(&address(), &new_ticket()).unwrap();
    assert!(message.validate(&ticket).is_none());
}

#[tokio::test]
async fn a_phone_needs_an_active_room_to_control_a_tv() {
    let service = RoomService::new();
    assert!(tv_pass(&service).await.is_err());
    let endpoint = loopback_endpoint(Vec::new()).await;
    service
        .install(0, crate::room::Session::Lobby(endpoint))
        .await
        .unwrap();
    assert!(tv_pass(&service).await.is_err());
    service.shutdown().await;
}

async fn respond(tv: &Endpoint, request: &Request, joined: bool) {
    let accepted = Accepted::wait(tv, &request.ticket).await.unwrap();
    let invite = parse_invite(&request.invite).unwrap();
    assert_eq!(accepted.invite.addr, invite.addr);
    assert_eq!(accepted.invite.ticket, invite.ticket);
    assert_eq!(accepted.name, request.name);
    reply(accepted.stream, joined).await.unwrap();
}

fn direct(endpoint: &Endpoint) -> EndpointAddr {
    EndpointAddr::new(endpoint.id()).with_ip_addr(endpoint.bound_sockets()[0])
}

async fn exchange(joined: bool) {
    let tv = loopback_endpoint(vec![ALPN.to_vec()]).await;
    let phone = loopback_endpoint(Vec::new()).await;
    let message = request();
    let answer = respond(&tv, &message, joined);
    let send = message.send(&phone, direct(&tv));
    let ((), result) = tokio::join!(answer, send);
    assert_eq!(result.is_ok(), joined);
    tv.close().await;
    phone.close().await;
}

#[tokio::test]
async fn tv_acknowledges_admission_and_refusal_over_a_separate_protocol() {
    exchange(true).await;
    exchange(false).await;
}

#[tokio::test]
async fn a_wrong_ticket_does_not_consume_the_offer() {
    let tv = loopback_endpoint(vec![ALPN.to_vec()]).await;
    let phone = loopback_endpoint(Vec::new()).await;
    let message = request();
    let clients = async {
        assert!(request().send(&phone, direct(&tv)).await.is_err());
        message.send(&phone, direct(&tv)).await.unwrap();
    };
    tokio::join!(respond(&tv, &message, true), clients);
    tv.close().await;
    phone.close().await;
}
