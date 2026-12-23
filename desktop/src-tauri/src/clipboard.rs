const MAX_BYTES: usize = 512 * 1024;

pub fn read() -> Option<String> {
    let text = arboard::Clipboard::new().ok()?.get_text().ok()?;
    if text.is_empty() {
        return None;
    }
    let mut end = text.len().min(MAX_BYTES);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    Some(text[..end].to_string())
}

fn write(text: &str) -> bool {
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(text.to_string()))
        .is_ok()
}

type Read = Box<dyn Fn() -> Option<String> + Send>;
type Write = Box<dyn Fn(&str) -> bool + Send>;

pub struct Watcher {
    read: Read,
    write: Write,
    seen: Option<String>,
    written: Option<String>,
}

impl Watcher {
    pub fn new() -> Self {
        Self::with(Box::new(read), Box::new(write))
    }

    pub fn with(read: Read, write: Write) -> Self {
        Self {
            read,
            write,
            seen: None,
            written: None,
        }
    }

    pub fn reset(&mut self) {
        self.seen = (self.read)();
    }

    pub fn write(&mut self, text: &str) {
        if (self.write)(text) {
            self.written = Some(text.to_string());
            self.seen = Some(text.to_string());
        }
    }

    pub fn changed(&mut self) -> Option<String> {
        let current = (self.read)()?;
        if self.seen.as_deref() == Some(current.as_str()) {
            return None;
        }
        self.seen = Some(current.clone());
        (self.written.as_deref() != Some(current.as_str())).then_some(current)
    }
}
