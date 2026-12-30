use super::*;
use crate::room::invite::friend_code;
use crate::room::tests::relay_address;

fn contact(id: PublicKey) -> Friend {
    Friend {
        name: "Alex".into(),
        code: friend_code(&relay_address(id)).unwrap(),
    }
}

#[tokio::test]
async fn only_verified_new_friends_can_be_added() {
    let dir = tempfile::tempdir().unwrap();
    let profile = Identity::load(dir.path()).unwrap();
    let friend = contact(SecretKey::generate().public());
    let own = profile.key.public();
    assert!(profile.remember(contact(own), true).await.is_err());
    assert!(friend.verify(own).is_err());
    assert!(profile.remember(friend, false).await.is_err());
    assert!(profile.profile().await.friends.is_empty());
}

#[tokio::test]
async fn friends_persist_by_authenticated_id_and_can_be_removed() {
    let dir = tempfile::tempdir().unwrap();
    let profile = Identity::load(dir.path()).unwrap();
    let id = SecretKey::generate().public();
    let mut friend = contact(id);
    profile.remember(friend.clone(), true).await.unwrap();
    friend.name = "Renamed".into();
    profile.remember(friend.clone(), false).await.unwrap();
    let restored = Identity::load(dir.path()).unwrap();
    assert_eq!(profile.key.public(), restored.key.public());
    assert_eq!(restored.profile().await.friends, vec![friend]);
    assert!(restored.knows(id).await);
    restored.remove(id).await.unwrap();
    assert!(!Identity::load(dir.path()).unwrap().knows(id).await);
}

#[test]
fn corrupt_profiles_are_never_silently_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("friends-v1.bin");
    fs::write(&path, b"broken").unwrap();
    assert!(Identity::load(dir.path()).is_err());
    assert_eq!(fs::read(path).unwrap(), b"broken");
}
