use serde_json::Value;
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
    time::Duration,
};

pub(super) struct MockResponse {
    pub(super) status: u16,
    pub(super) body: String,
}

pub(super) struct MockServer {
    pub(super) base: String,
    requests: Arc<Mutex<Vec<String>>>,
    thread: Option<thread::JoinHandle<()>>,
}

impl MockServer {
    pub(super) fn start(responses: Vec<MockResponse>) -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let received = requests.clone();
        let thread = thread::spawn(move || serve(listener, responses, received));
        Self {
            base: format!("http://{address}/v2/"),
            requests,
            thread: Some(thread),
        }
    }

    pub(super) fn finish(mut self) -> Vec<String> {
        self.thread.take().unwrap().join().unwrap();
        Arc::try_unwrap(self.requests)
            .unwrap()
            .into_inner()
            .unwrap()
    }
}

fn serve(listener: TcpListener, responses: Vec<MockResponse>, received: Arc<Mutex<Vec<String>>>) {
    for response in responses {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let request = read_request(&mut stream);
        received.lock().unwrap().push(request);
        response.write(&mut stream);
    }
}

fn read_request(stream: &mut TcpStream) -> String {
    let mut bytes = Vec::new();
    let mut buffer = [0_u8; 2048];
    loop {
        let read = stream.read(&mut buffer).unwrap();
        if read == 0 {
            break;
        }
        bytes.extend_from_slice(&buffer[..read]);
        if bytes.windows(4).any(|window| window == b"\r\n\r\n") {
            break;
        }
    }
    String::from_utf8(bytes).unwrap()
}

impl MockResponse {
    fn write(&self, stream: &mut TcpStream) {
        let reason = reqwest::StatusCode::from_u16(self.status)
            .unwrap()
            .canonical_reason()
            .unwrap_or("Error");
        write!(
            stream,
            "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            self.status,
            reason,
            self.body.len(),
            self.body
        ).unwrap();
    }
}

pub(super) fn response(value: Value) -> MockResponse {
    MockResponse {
        status: 200,
        body: value.to_string(),
    }
}
