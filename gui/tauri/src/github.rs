use reqwest::redirect::Policy;
use serde::Deserialize;
use serde_json::Value;
use std::time::Duration;
use url::Url;

const GH_API_RELEASES: &str = "https://api.github.com/repos/SlimeVR/SlimeVR-Tracker-ESP/releases";
const GH_RELEASES_PATH_PREFIX: &str = "/SlimeVR/SlimeVR-Tracker-ESP/releases/download/";
const GH_API_PATH_PREFIX: &str = "/repos/SlimeVR/SlimeVR-Tracker-ESP/";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_REDIRECTS: usize = 5;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const USER_AGENT: &str = "BunTracker";

#[derive(Deserialize)]
#[serde(tag = "type")]
pub enum GhGetOptions {
    #[serde(rename = "fw-releases")]
    FwReleases,
    #[serde(rename = "asset")]
    Asset { url: String },
}

pub fn has_forbidden_url_chars(raw: &str) -> bool {
    raw.chars()
        .any(|c| c == '\\' || c.is_whitespace() || c.is_control())
}

fn is_clean_https_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}

pub fn is_allowed_gh_initial_url(raw: &str) -> bool {
    if has_forbidden_url_chars(raw) {
        return false;
    }
    let Ok(url) = Url::parse(raw) else {
        return false;
    };
    if !is_clean_https_url(&url) {
        return false;
    }
    match url.host_str() {
        Some("api.github.com") => {
            url.path() == "/repos/SlimeVR/SlimeVR-Tracker-ESP/releases" && url.query().is_none()
        }
        Some("github.com") => url.path().starts_with(GH_RELEASES_PATH_PREFIX),
        _ => false,
    }
}

pub fn is_allowed_gh_redirect_url(url: &Url) -> bool {
    if !is_clean_https_url(url) {
        return false;
    }
    match url.host_str() {
        Some("api.github.com") => url.path().starts_with(GH_API_PATH_PREFIX),
        Some("github.com") => url.path().starts_with(GH_RELEASES_PATH_PREFIX),
        Some("objects.githubusercontent.com") | Some("release-assets.githubusercontent.com") => {
            true
        }
        _ => false,
    }
}

fn build_client() -> Result<reqwest::Client, String> {
    let policy = Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            return attempt.error("too many redirects");
        }
        if !is_allowed_gh_redirect_url(attempt.url()) {
            let msg = format!("redirect URL not allowed: {}", attempt.url());
            return attempt.error(msg);
        }
        attempt.follow()
    });
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(policy)
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| format!("failed to build HTTP client: {e}"))
}

async fn read_bounded_bytes(mut resp: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(format!(
                "GitHub response too large ({len} bytes, max {max_bytes})"
            ));
        }
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|e| format!("failed reading GitHub response: {e}"))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!("GitHub response exceeded {max_bytes} byte limit"));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

#[tauri::command]
pub async fn gh_get(options: GhGetOptions) -> Result<Value, String> {
    let (target_url, accept, expect_array) = match options {
        GhGetOptions::FwReleases => (GH_API_RELEASES.to_string(), "application/vnd.github+json", true),
        GhGetOptions::Asset { url } => (url, "application/json", false),
    };

    if !is_allowed_gh_initial_url(&target_url) {
        return Err(format!("GitHub URL not allowed: {target_url}"));
    }

    let client = build_client()?;
    let resp = client
        .get(&target_url)
        .header(reqwest::header::ACCEPT, accept)
        .send()
        .await
        .map_err(|e| format!("GitHub request failed: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub request failed with HTTP {}",
            resp.status().as_u16()
        ));
    }

    let body = read_bounded_bytes(resp, MAX_RESPONSE_BYTES).await?;
    let parsed: Value =
        serde_json::from_slice(&body).map_err(|e| format!("invalid JSON from GitHub: {e}"))?;

    if expect_array && !parsed.is_array() {
        return Err("expected JSON array from GitHub releases API".into());
    }
    if !expect_array && !parsed.is_object() {
        return Err("expected JSON object from GitHub release asset".into());
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initial_url_allowlist_accepts_only_slimevr_firmware_endpoints() {
        assert!(is_allowed_gh_initial_url(GH_API_RELEASES));
        assert!(is_allowed_gh_initial_url(
            "https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json"
        ));

        // Disallowed repos, schemes, hosts, ports, userinfo, and traversal
        assert!(!is_allowed_gh_initial_url(
            "https://github.com/OtherOrg/OtherRepo/releases/download/v1.0.0/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/../../OtherOrg/repo/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://api.github.com/repos/OtherOrg/OtherRepo/releases"
        ));
        assert!(!is_allowed_gh_initial_url(
            "http://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://github.com:8443/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://user@github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://evil.com\\@github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://objects.githubusercontent.com/github-production-release-asset/deploy.json"
        ));
        assert!(!is_allowed_gh_initial_url(
            "https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json\n"
        ));
    }

    #[test]
    fn redirect_allowlist_permits_github_asset_hosts_only() {
        let ok_urls = [
            "https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345",
            "https://release-assets.githubusercontent.com/github-production-release-asset/12345",
            "https://github.com/SlimeVR/SlimeVR-Tracker-ESP/releases/download/v0.5.0/deploy.json",
            "https://api.github.com/repos/SlimeVR/SlimeVR-Tracker-ESP/releases",
        ];
        for raw in ok_urls {
            let parsed = Url::parse(raw).unwrap();
            assert!(is_allowed_gh_redirect_url(&parsed), "should allow {raw}");
        }

        let bad_urls = [
            "http://objects.githubusercontent.com/asset",
            "https://objects.githubusercontent.com:8443/asset",
            "https://user@objects.githubusercontent.com/asset",
            "https://objects.githubusercontent.com.evil.com/asset",
            "https://raw.githubusercontent.com/SlimeVR/SlimeVR-Tracker-ESP/main/README.md",
            "https://github.com/OtherOrg/repo/releases/download/v1/deploy.json",
            "https://evil.com/deploy.json",
        ];
        for raw in bad_urls {
            let parsed = Url::parse(raw).unwrap();
            assert!(!is_allowed_gh_redirect_url(&parsed), "should reject {raw}");
        }
    }
}
