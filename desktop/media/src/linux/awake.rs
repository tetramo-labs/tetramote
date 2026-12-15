use std::process::{Child, Command, Stdio};

pub struct Awake(Child);

impl Awake {
    pub fn hold() -> std::io::Result<Self> {
        Command::new("systemd-inhibit")
            .args([
                "--what=idle",
                "--who=Tetramote",
                "--why=Remote session",
                "cat",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .map(Self)
    }
}

impl Drop for Awake {
    fn drop(&mut self) {
        self.0.stdin.take();
        let _ = self.0.wait();
    }
}
