"use strict";

const { problem } = require("./endpoint.cjs");

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Optional Cloudflare Turnstile verifier for activating hosted trial sessions.
 * Automatically stays inactive unless both siteKey and secretKey are configured.
 */
class TurnstileVerifier {
  constructor(config, { fetchImpl = fetch } = {}) {
    this.siteKeyValue = typeof config.turnstileSiteKey === "string" ? config.turnstileSiteKey.trim() : "";
    this.secretKeyValue = typeof config.turnstileSecretKey === "string" ? config.turnstileSecretKey.trim() : "";
    this.fetchImpl = fetchImpl;
    this.verifiedVisitors = new Map();
  }

  isRequired() {
    return Boolean(this.siteKeyValue && this.secretKeyValue);
  }

  siteKey() {
    return this.isRequired() ? this.siteKeyValue : null;
  }

  isVerified(visitorId, now = Date.now()) {
    if (!this.isRequired()) return true;
    const expiry = this.verifiedVisitors.get(visitorId);
    if (!expiry) return false;
    if (expiry <= now) {
      this.verifiedVisitors.delete(visitorId);
      return false;
    }
    return true;
  }

  markVerified(visitorId, expiresAt) {
    const now = Date.now();
    for (const [id, expiry] of this.verifiedVisitors) {
      if (expiry <= now) this.verifiedVisitors.delete(id);
    }
    this.verifiedVisitors.set(visitorId, expiresAt);
  }

  async verifyForVisitor(visitor, token, remoteIp) {
    if (!this.isRequired() || this.isVerified(visitor.id)) {
      return true;
    }
    const trimmed = typeof token === "string" ? token.trim() : "";
    if (!trimmed || trimmed.length > 4096) {
      throw problem(400, "DEMO_VERIFICATION_REQUIRED", "请先完成体验验证后再启用内置体验模型。");
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const form = new URLSearchParams();
      form.set("secret", this.secretKeyValue);
      form.set("response", trimmed);
      if (remoteIp && typeof remoteIp === "string") {
        form.set("remoteip", remoteIp);
      }
      const response = await this.fetchImpl(TURNSTILE_VERIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw problem(503, "DEMO_VERIFICATION_UNAVAILABLE", "体验验证服务暂时不可用，请稍后重试或直接填写自己的 API Key。");
      }
      const payload = await response.json();
      if (!payload || payload.success !== true) {
        throw problem(403, "DEMO_VERIFICATION_FAILED", "体验验证未通过，请刷新验证后重试或直接填写自己的 API Key。");
      }
      this.markVerified(visitor.id, visitor.expiresAt);
      return true;
    } catch (error) {
      if (error && (error.statusCode || error.status)) throw error;
      throw problem(503, "DEMO_VERIFICATION_UNAVAILABLE", "体验验证超时，请稍后重试或直接填写自己的 API Key。");
    } finally {
      clearTimeout(timer);
    }
  }
}

module.exports = { TurnstileVerifier, TURNSTILE_VERIFY_URL };
