# Security Policy 安全政策

## Supported Versions 支持的版本

| Version 版本 | Supported 是否支持 |
| --- | --- |
| Latest release 最新发布版 (currently v0.9.x) | ✅ |
| `beta` branch (development) | ✅ security fixes land here first 安全修复先落 beta |
| Older releases 旧版本 | ❌ please upgrade 请升级 |

AI-Novel-Writing-Assistant (Biz Novel Studio) is a self-hosted / desktop application. Your API keys, manuscripts, and local data stay on your own machine or server unless you configure a remote model provider. Demo / staging deployments operated by the maintainer are not covered as production services.

本项目是自托管 / 桌面应用。你的 API Key、稿件和本地数据默认只留在你自己的机器或服务器上（你配置的远程模型供应商除外）。维护者运营的演示 / 预发部署不按生产服务承诺。

## Reporting a Vulnerability 报告漏洞

**Please do not open a public issue for security vulnerabilities, leaked credentials, or API keys.**
**请不要用公开 issue 报告安全漏洞、泄露的凭证或 API Key。**

Use GitHub's private vulnerability reporting instead:

1. Go to the repository's **Security** tab → **Report a vulnerability**.
2. Describe the issue, affected version / branch, reproduction steps, and impact. Do not include real API keys, passwords, or other people's manuscripts in the report — redact them first.
3. The maintainer will acknowledge the report and work with you on a fix and disclosure timeline.

请使用 GitHub 的私密漏洞报告：仓库 **Security** 标签 → **Report a vulnerability**。报告里请先脱敏，不要贴真实 API Key、密码或他人稿件。

If private reporting is unavailable in your region, contact the maintainer privately through the channels listed on https://biznovelstudio.com and mark the message as a security report. Do not post exploit details publicly before a fix is available.

## Scope 范围

In scope, for example:

- Remote code execution, path traversal, or arbitrary file read/write in the server or desktop shell
- Authentication / authorization bypass in the web deployment
- Leakage of stored API keys or credentials through the API, logs, exports, or generated files
- SSRF through model-provider endpoint configuration

Out of scope, for example:

- Issues that require the attacker to already have full local access to the user's machine or server
- Model output quality, prompt injection in generated fiction, or content produced by a user-configured model
- Vulnerabilities in third-party model providers themselves (report those to the provider)

## Disclosure 披露

We aim to fix confirmed vulnerabilities in `beta` first and include them in the next release, crediting the reporter in the release notes unless they prefer to stay anonymous. Please give us reasonable time to ship a fix before public disclosure.
