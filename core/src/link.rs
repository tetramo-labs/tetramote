//! The shared link `https://remote.tetramote.com/#id=…&secret=…&name=…&machine=…`, secret after `#` so no server sees
//! it. Changing the format breaks every shared link; readers ignore unknown parameters, so `machine` is optional.

pub const ORIGIN: &str = "https://remote.tetramote.com/";
const HOST: &str = "remote.tetramote.com";
const DEFAULT_NAME: &str = "Computer";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub endpoint_id: String,
    pub secret: String,
    pub name: String,
    pub machine: Option<String>,
}

const UNRESERVED: &[u8] = b"-_.~";

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || UNRESERVED.contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' => {
                let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn hex_of_len(s: &str, len: usize) -> Option<String> {
    (s.len() == len && s.bytes().all(|b| b.is_ascii_hexdigit())).then(|| s.to_ascii_lowercase())
}

/// `machine` is the computer's machine id (`sync::machine_id`), which tells a computer that got a new key apart
/// from a different computer.
pub fn make(endpoint_id: &str, secret: &str, name: &str, machine: Option<&str>) -> String {
    let machine = machine.map_or(String::new(), |m| format!("&machine={m}"));
    format!(
        "{ORIGIN}#id={endpoint_id}&secret={secret}&name={}{machine}",
        encode(name)
    )
}

/// The link that carries an account key, `https://remote.tetramote.com/#account=XXXX-…`.
pub fn make_account(key: &str) -> String {
    format!("{ORIGIN}#account={key}")
}

/// The key in an account link, or `text` itself when it isn't a link. Says nothing about whether it's a valid key.
pub fn parse_account(text: &str) -> Option<String> {
    let text = text.trim();
    let rest = text
        .strip_prefix("https://")
        .or_else(|| text.strip_prefix("http://"))
        .unwrap_or(text);
    let Some((location, fragment)) = rest.split_once('#') else {
        return (!text.is_empty()).then(|| text.to_string());
    };
    if !location.trim_end_matches('/').eq_ignore_ascii_case(HOST) {
        return None;
    }
    fragment
        .split('&')
        .find_map(|part| part.strip_prefix("account="))
        .and_then(decode)
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
}

/// Accepts the link with or without its scheme or trailing slash; anything else is `None`.
pub fn parse(text: &str) -> Option<Link> {
    let text = text.trim();
    let rest = text
        .strip_prefix("https://")
        .or_else(|| text.strip_prefix("http://"))
        .unwrap_or(text);
    let (location, fragment) = rest.split_once('#')?;
    if !location.trim_end_matches('/').eq_ignore_ascii_case(HOST) {
        return None;
    }
    let (mut id, mut secret, mut name, mut machine) = (None, None, None, None);
    for part in fragment.split('&') {
        let (key, value) = part.split_once('=')?;
        let value = decode(value)?;
        match key {
            "id" => id = hex_of_len(&value, 64),
            "secret" => {
                secret = match value.strip_prefix("guest-") {
                    Some(token) => hex_of_len(token, 32).map(|s| format!("guest-{s}")),
                    None => hex_of_len(&value, 32),
                }
            }
            "name" => name = Some(value),
            "machine" => machine = hex_of_len(&value, 16),
            _ => {}
        }
    }
    Some(Link {
        endpoint_id: id?,
        secret: secret?,
        name: name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| DEFAULT_NAME.into()),
        machine,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "20335dac186d6285c52b0dbe2f7b91a73dadbea6abe08d6e9aa777fe2bfe99e5";
    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn makes_and_parses_a_link() {
        let link = make(ID, SECRET, "Fosse’s Mac", None);
        assert_eq!(
            link,
            "https://remote.tetramote.com/#id=20335dac186d6285c52b0dbe2f7b91a73dadbea6abe08d6e9aa777fe2bfe99e5&secret=0123456789abcdef0123456789abcdef&name=Fosse%E2%80%99s%20Mac"
        );
        assert_eq!(
            parse(&link),
            Some(Link {
                endpoint_id: ID.into(),
                secret: SECRET.into(),
                name: "Fosse’s Mac".into(),
                machine: None,
            })
        );
    }

    #[test]
    fn carries_the_machine_id() {
        let link = make(ID, SECRET, "Mac", Some("0f1e2d3c4b5a6978"));
        assert_eq!(
            link,
            "https://remote.tetramote.com/#id=20335dac186d6285c52b0dbe2f7b91a73dadbea6abe08d6e9aa777fe2bfe99e5&secret=0123456789abcdef0123456789abcdef&name=Mac&machine=0f1e2d3c4b5a6978"
        );
        assert_eq!(
            parse(&link).unwrap().machine.as_deref(),
            Some("0f1e2d3c4b5a6978")
        );
        assert_eq!(
            parse(&format!("{ORIGIN}#id={ID}&secret={SECRET}&machine=xyz"))
                .unwrap()
                .machine,
            None
        );
    }

    #[test]
    fn makes_and_parses_account_links() {
        let link = make_account("0012-4567-89AB-CDEF-GHJK-MNPQ");
        assert_eq!(
            link,
            "https://remote.tetramote.com/#account=0012-4567-89AB-CDEF-GHJK-MNPQ"
        );
        assert_eq!(
            parse_account(&link).as_deref(),
            Some("0012-4567-89AB-CDEF-GHJK-MNPQ")
        );
        assert_eq!(parse_account(" 0012 4567 ").as_deref(), Some("0012 4567"));
        assert_eq!(parse_account("https://example.com/#account=0012"), None);
        assert_eq!(parse(&link), None);
    }

    #[test]
    fn accepts_loose_forms_and_defaults_the_name() {
        let upper = format!(
            "  remote.tetramote.com#id={}&secret={}  ",
            ID.to_uppercase(),
            SECRET.to_uppercase()
        );
        let parsed = parse(&upper).unwrap();
        assert_eq!(parsed.endpoint_id, ID);
        assert_eq!(parsed.secret, SECRET);
        assert_eq!(parsed.name, "Computer");
    }

    #[test]
    fn rejects_other_hosts_and_malformed_values() {
        assert_eq!(
            parse(&format!("https://example.com/#id={ID}&secret={SECRET}")),
            None
        );
        assert_eq!(
            parse(&format!(
                "https://remote.tetramote.com/?id={ID}&secret={SECRET}"
            )),
            None
        );
        assert_eq!(
            parse(&format!("https://remote.tetramote.com/#id={ID}")),
            None
        );
        assert_eq!(
            parse(&format!(
                "https://remote.tetramote.com/#id=abc&secret={SECRET}"
            )),
            None
        );
        assert_eq!(
            parse(&format!("https://remote.tetramote.com/#id={ID}&secret=xyz")),
            None
        );
        assert_eq!(
            parse(&format!(
                "https://remote.tetramote.com/#id={ID}&secret={SECRET}&name=%E0%A4%A"
            )),
            None
        );
        assert_eq!(
            parse("tetramote://pair?ticket=t&secret=0123456789abcdef0123456789abcdef"),
            None
        );
    }
}
