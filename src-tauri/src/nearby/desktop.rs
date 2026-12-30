use mdns_sd::{IfKind, Receiver, ServiceDaemon, ServiceEvent, ServiceInfo};
use tauri::AppHandle;

use super::{Change, UNAVAILABLE};

const SERVICE: &str = "_sp-pair-v1._udp.local.";

pub(super) struct Discovery(ServiceDaemon);

pub(super) struct Browser {
    _discovery: Discovery,
    events: Receiver<ServiceEvent>,
}

impl Discovery {
    async fn start() -> Result<Self, String> {
        tokio::task::spawn_blocking(|| {
            let daemon = Self(ServiceDaemon::new().map_err(|_| UNAVAILABLE)?);
            daemon
                .0
                .disable_interface(IfKind::IPv6)
                .map_err(|_| UNAVAILABLE)?;
            Ok(daemon)
        })
        .await
        .map_err(|_| UNAVAILABLE)?
    }

    pub(super) async fn publish(_: AppHandle, instance: &str, port: u16) -> Result<Self, String> {
        let discovery = Self::start().await?;
        let host = format!("{instance}.local.");
        let mut service = ServiceInfo::new(SERVICE, instance, &host, "", port, None)
            .map_err(|_| UNAVAILABLE)?
            .enable_addr_auto();
        service.set_host_ttl(30).map_err(|_| UNAVAILABLE)?;
        service.set_other_ttl(30).map_err(|_| UNAVAILABLE)?;
        discovery.0.register(service).map_err(|_| UNAVAILABLE)?;
        Ok(discovery)
    }
}

impl Drop for Discovery {
    fn drop(&mut self) {
        let _ = self.0.shutdown();
    }
}

impl Browser {
    pub(super) async fn open(_: AppHandle) -> Result<Self, String> {
        let discovery = Discovery::start().await?;
        let events = discovery.0.browse(SERVICE).map_err(|_| UNAVAILABLE)?;
        Ok(Self {
            _discovery: discovery,
            events,
        })
    }

    pub(super) async fn next(&mut self) -> Result<Change, String> {
        loop {
            let event = self.events.recv_async().await.map_err(|_| UNAVAILABLE)?;
            if let Some(change) = change(event) {
                return Ok(change);
            }
        }
    }
}

fn change(event: ServiceEvent) -> Option<Change> {
    match event {
        ServiceEvent::ServiceResolved(info) => Some(resolved(&info)),
        ServiceEvent::ServiceRemoved(_, name) => Some(Change {
            instance: instance(&name),
            addresses: Vec::new(),
            port: 0,
            tv: false,
        }),
        _ => None,
    }
}

fn resolved(info: &mdns_sd::ResolvedService) -> Change {
    let addresses = info
        .get_addresses_v4()
        .into_iter()
        .map(Into::into)
        .collect();
    Change {
        instance: instance(info.get_fullname()),
        addresses,
        port: info.get_port(),
        tv: info.get_property_val_str("platform") == Some("tv"),
    }
}

fn instance(name: &str) -> String {
    name.split('.').next().unwrap_or_default().to_owned()
}
