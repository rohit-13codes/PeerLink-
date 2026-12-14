# PeerLink — Complete Documentation Index

**Project:** PeerLink — Decentralized Peer-to-Peer Communication and Intelligent Network Analytics Platform  
**Status:** Phases 0–14 Complete (Specification, Architecture, Implementation, Testing, Deployment & Research)  

---

## Document Package

| # | Document | Path | Summary |
| :--- | :--- | :--- | :--- |
| **01** | Software Requirements Specification (SRS) | [01-software-requirements-specification.md](requirements/01-software-requirements-specification.md) | Functional & non-functional requirements, user stories, and scope across Connect, Intelligence, and Research Lab. |
| **02** | Software Architecture Document (SAD) | [02-software-architecture-document.md](architecture/02-software-architecture-document.md) | 5-component WebRTC architecture, versioned envelopes, file state machine, chunk framing, ADRs (`ADR-001`–`008`), monorepo layout, and deployment topology. |
| **02a** | Architecture Decision Records | [ADR-001-to-008.md](architecture/decisions/ADR-001-to-008.md) | Key architectural trade-offs and decisions (`ADR-001` through `ADR-008`). |
| **03** | Database Design | [03-database-design.md](database/03-database-design.md) | PostgreSQL 10-entity ERD, data dictionary, 6-migration outline, and 5 local IndexedDB stores. |
| **04** | Security and Privacy Document | [04-security-and-privacy.md](security/04-security-and-privacy.md) | HTTPS/WSS/DTLS layers, cryptographic peer identity binding, OWASP WebSocket controls, SHA-256 file safety, and opt-in telemetry consent. |
| **05** | Research Methodology | [05-research-methodology.md](research/05-research-methodology.md) | Research questions, controlled network scenarios, two-tier dataset design, data-leakage-free ML splits, baseline comparison, and anomaly evaluation. |
| **06** | UI/UX Specification | [06-ui-ux-specification.md](requirements/06-ui-ux-specification.md) | Navigation rail, 10 application views, connection transparency rules, and Tailwind visual design tokens. |
| **07** | Development and Testing Plan | [07-development-and-testing-plan.md](07-development-and-testing-plan.md) | 15-phase roadmap with acceptance gates, Git workflow, and real-world two-computer testing matrix. |
| **07a** | LAN & Internet STUN/TURN Setup | [07-lan-and-internet-setup.md](networking/07-lan-and-internet-setup.md) | Same-Wi-Fi, mobile hotspot, `coturn` deployment, and two-computer relay test runbook. |
| **10** | EDA Interim Report | [10-eda-interim-report.md](research/10-eda-interim-report.md) | Exploratory data analysis workflow, browser missingness audits, and confounder controls. |
| **11** | ML Model Cards | [11-ml-model-cards.md](research/11-ml-model-cards.md) | Regression & anomaly detection model specifications, leakage guards, and non-goals. |
| **13** | Testing & Optimization Report | [13-testing-and-optimization-report.md](13-testing-and-optimization-report.md) | Bugs fixed, bundle optimization metrics, Vitest/pytest/Playwright results, and E2E matrix coverage. |
| **14a** | Deployment Runbook | [14-deployment-runbook.md](deployment/14-deployment-runbook.md) | Production Docker Compose, Nginx, PostgreSQL migrations, `coturn` VPS ports, and TLS/WSS operations. |
| **14b** | Final Research Report | [14-final-research-report.md](research/14-final-research-report.md) | Research questions RQ1–RQ5, observed synthetic & loopback benchmarks, and empirical scope boundaries. |
| **14c** | Demo & Portfolio Guide | [14-demo-and-portfolio-guide.md](14-demo-and-portfolio-guide.md) | Local live demo walkthrough, verified resume bullets, and technical interview prep. |

---

## Release Completion Checklist

- [x] Phase 0–12 Architecture, Core P2P Platform, Telemetry ETL, EDA & ML Intelligence
- [x] Phase 13 Security/Load Benchmarks, Route Code Splitting, Bug Fixes & Two-Browser Playwright E2E
- [x] Phase 14 Production Docker/Compose Infrastructure, Power BI Export, Deployment Runbook & Research Release
