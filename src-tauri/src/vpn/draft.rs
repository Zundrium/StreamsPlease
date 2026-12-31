use serde::{Deserialize, Serialize};

use super::config::{check_routes, invalid, values, Entries, Sections, VpnFile};

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VpnDraft {
    name: String,
    private_key: String,
    public_key: String,
    endpoint: String,
    address: String,
    dns: String,
    preshared_key: String,
    mtu: String,
    keepalive: String,
}

fn joined(entries: &Entries<'_>, key: &str) -> String {
    values(entries, key).collect::<Vec<_>>().join(", ")
}

fn section(title: &str, fields: &[(&str, &str)]) -> Result<String, String> {
    let mut text = format!("[{title}]\n");
    for (name, value) in fields {
        if value.contains(char::is_control) {
            return Err(invalid(name));
        }
        if !value.trim().is_empty() {
            text += &format!("{name} = {}\n", value.trim());
        }
    }
    Ok(text)
}

impl VpnDraft {
    // Some providers leave the private key out of the file, so a missing key is not an error here.
    pub(super) fn read(file: &VpnFile) -> Result<Self, String> {
        let sections = Sections::read(&file.document)?;
        let peer = sections.peer()?;
        check_routes(peer)?;
        let interface = &sections.interface;
        Ok(Self {
            private_key: joined(interface, "privatekey"),
            address: joined(interface, "address"),
            dns: joined(interface, "dns"),
            mtu: joined(interface, "mtu"),
            ..Self::server(&file.name, peer)
        })
    }

    fn server(name: &str, peer: &Entries<'_>) -> Self {
        Self {
            name: name.into(),
            public_key: joined(peer, "publickey"),
            endpoint: joined(peer, "endpoint"),
            preshared_key: joined(peer, "presharedkey"),
            keepalive: joined(peer, "persistentkeepalive"),
            ..Self::default()
        }
    }

    pub(super) fn file(&self) -> Result<VpnFile, String> {
        let interface = [
            ("PrivateKey", self.private_key.as_str()),
            ("Address", &self.address),
            ("DNS", &self.dns),
            ("MTU", &self.mtu),
        ];
        let document = section("Interface", &interface)? + &self.peer()?;
        Ok(VpnFile::new(&self.name, document))
    }

    fn peer(&self) -> Result<String, String> {
        let peer = [
            ("PublicKey", self.public_key.as_str()),
            ("PresharedKey", &self.preshared_key),
            ("AllowedIPs", "0.0.0.0/0, ::/0"),
            ("Endpoint", &self.endpoint),
            ("PersistentKeepalive", &self.keepalive),
        ];
        section("Peer", &peer)
    }
}
