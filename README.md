# University Equipment Management System

A containerized full-stack web application deployed on **AWS (Track B: Containers)** for university administrators to register equipment, manage availability statuses (`AVAILABLE`, `BORROWED`, `MAINTENANCE`, `DAMAGED`), and enforce borrowing/return rules with persistent storage in **Amazon RDS (MySQL 8.4 LTS)**.

---

## As-Built Architecture

```mermaid
flowchart LR
    Admin["Administrator Browser / curl"] -->|"HTTP :80"| IGW["Internet Gateway"]
    GHA["GitHub Actions CI/CD"] -.->|"docker push"| ECR["Amazon ECR (Private)<br/>equipment-api & equipment-web"]

    subgraph AWS["AWS Cloud (VPC)"]
        subgraph PubSub["Public Subnets (2 AZs — IGW)"]
            EC2SG["EC2 Security Group<br/>HTTP :80 (0.0.0.0/0)<br/>SSH :22 (My IP)"]
            subgraph EC2["Amazon EC2 (Docker + Compose, 20 GiB gp3)<br/>IAM Role: equipment-ec2-role (Pull-Only)"]
                Web["equipment-web<br/>React SPA + Nginx (:80)<br/>restart: always"]
                Api["equipment-api<br/>Node.js + Express (:3000 internal)<br/>restart: always"]
                Web -->|"Docker Bridge Network"| Api
            end
            IGW --> EC2SG --> Web
        end

        subgraph PrivSub["Private Subnets (2 AZs)"]
            RDSSG["RDS Security Group<br/>TCP :3306 from ec2-sg ONLY"]
            RDS[("Amazon RDS MySQL 8.4 LTS<br/>Public Access: No")]
            RDSSG --> RDS
        end

        Api -->|"MySQL :3306"| RDSSG
    end

    ECR -.->|"docker pull only"| EC2
    EC2 -.->|"awslogs driver"| CW["Amazon CloudWatch Logs"]
```

See [docs/architecture-diagram.md](docs/architecture-diagram.md) for the full design rationale, Week 12 → As-Built evolution, and architectural trade-offs.

---

## AWS Services Used

| Service | Purpose |
| :--- | :--- |
| **Amazon VPC** | Network isolation with 2 Public Subnets (IGW) and 2 Private Subnets across 2 AZs (no NAT Gateway) |
| **Amazon EC2** | Application host (`t3.micro`, 2 vCPUs, 20 GiB `gp3`) pulling and running both containers via Docker Compose |
| **Amazon RDS (MySQL 8.4 LTS)** | Managed relational database in Private Subnets (`Public access: No`, 1-day automated backups, zero Extended Support surcharge) |
| **Amazon ECR** | Two private repositories (`equipment-api` and `equipment-web`) built & pushed via keyless GitHub Actions OIDC |
| **AWS IAM** | Zero static keys: EC2 pull-only role (`equipment-ec2-role`) + GitHub OIDC push role (`github-ecr-push-role`) scoped strictly to the 2 ECR ARNs |
| **Amazon CloudWatch Logs** | Centralized container log collection via Docker `awslogs` driver |

---

## Repository Structure

```text
AWS-Project/
├── .github/workflows/
│   └── push-ecr.yml              # CI/CD workflow: builds & pushes API + Web images to ECR
├── api/                          # Container 1: Node.js + Express REST API
│   ├── src/
│   │   ├── config/db.js          # MySQL pool, startup retry loop & auto-table init
│   │   ├── routes/equipment.js   # CRUD routes, filtering & borrowing/return validation
│   │   └── index.js              # Express app, /health, request logging & graceful shutdown
│   ├── Dockerfile
│   └── package.json
├── web/                          # Container 2: React Admin Dashboard + Nginx Reverse Proxy
│   ├── src/
│   │   ├── App.tsx               # Admin UI (Create, Filter, Borrow, Return, Edit, Delete)
│   │   ├── styles.css            # Responsive dashboard styling
│   │   ├── main.tsx
│   │   └── vite-env.d.ts
│   ├── nginx.conf                # Reverse proxy (/equipment & /health -> equipment-api:3000)
│   ├── Dockerfile                # Multi-stage build (Node 20 build -> Nginx Alpine)
│   └── package.json
├── scripts/                      # Automated Testing & Evidence Scripts
│   ├── test-functionality.sh     # CRUD lifecycle, filtering & borrowing/return rules
│   ├── test-persistence.sh       # Data persistence across `docker compose restart`
│   ├── test-security.sh          # Port 3000/3306 isolation, malformed JSON & SQLi probes
│   └── test-recovery.sh          # Simulated SIGKILL process crash auto-restart verification
├── docs/
│   ├── architecture-diagram.md   # As-built architecture diagram & design trade-offs
│   ├── deployment-plan.md        # Full AWS provisioning, deployment & cleanup guide
│   └── architecture.png          # Initial Week 12 architecture diagram
├── docker-compose.yml            # Production / EC2 orchestration (pull from ECR + RDS + awslogs)
├── docker-compose.local.yml      # Local development override (adds local MySQL 8.4 container)
├── .env.example                  # Environment variable template (no secrets)
├── .gitignore                    # Excludes .env, *.pem, credentials, node_modules, dist
└── README.md
```

---

## Data Model (`equipment` Table)

Automatically created on API startup (`CREATE TABLE IF NOT EXISTS equipment ...`).

| Attribute | Data Type | Constraints / Notes |
| :--- | :--- | :--- |
| `equipmentId` | `VARCHAR(50)` | Primary Key (e.g., `EQ-001`) |
| `equipmentName` | `VARCHAR(255)` | NOT NULL |
| `category` | `VARCHAR(100)` | NOT NULL |
| `brand` | `VARCHAR(100)` | NOT NULL |
| `availability` | `ENUM` | `AVAILABLE`, `BORROWED`, `MAINTENANCE`, `DAMAGED` (Default: `AVAILABLE`) |
| `borrowerName` | `VARCHAR(255)` | Required when `BORROWED`; cleared (`NULL`) when returned to `AVAILABLE` |
| `borrowerId` | `VARCHAR(100)` | Required when `BORROWED`; cleared (`NULL`) when returned to `AVAILABLE` |
| `borrowDate` | `DATETIME` | Required when `BORROWED`; cleared (`NULL`) when returned to `AVAILABLE` |
| `dueDate` | `DATETIME` | Required when `BORROWED` (`>= borrowDate`); cleared (`NULL`) when `AVAILABLE` |
| `createdAt` | `DATETIME` | Auto-managed timestamp |
| `updatedAt` | `DATETIME` | Auto-updated timestamp |

---

## REST API Endpoints

All external requests enter via Nginx on port `80` and are reverse-proxied internally to `equipment-api:3000`.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Verifies API and Amazon RDS MySQL connectivity (`200` ok / `503` disconnected) |
| `POST` | `/equipment` | Register new equipment (`201` created, `400` invalid input, `409` duplicate ID) |
| `GET` | `/equipment` | List equipment with optional filters: `?availability=`, `?category=`, `?search=` |
| `GET` | `/equipment/:equipmentId` | Retrieve a single equipment record (`404` if not found) |
| `PUT` | `/equipment/:equipmentId` | Update details/status; enforces borrowing fields on `BORROWED` and clears them on `AVAILABLE` |
| `DELETE` | `/equipment/:equipmentId` | Delete an equipment record (`404` if not found) |

---

## Deployment & Local Development

### Step-by-Step AWS Deployment (EC2 + RDS MySQL 8.4 LTS + ECR + CloudWatch)
1. **Provision VPC & Security Groups:** Create `equipment-vpc` (2 AZs, 2 Public Subnets with IGW, 2 Private Subnets, no NAT Gateway). Create `ec2-sg` (Inbound: HTTP `80` from `0.0.0.0/0`, SSH `22` from `My IP`) and `rds-sg` (Inbound: MySQL `3306` from `ec2-sg` only).
2. **Create ECR Repositories:** Create two private Mutable (`AES-256`) repositories: `equipment-api` and `equipment-web`.
3. **Configure Least-Privilege IAM (Zero Static Keys):**
   - Create EC2 role `equipment-ec2-role` (`AmazonEC2ContainerRegistryReadOnly` + `CloudWatchAgentServerPolicy`).
   - Add GitHub OIDC provider (`token.actions.githubusercontent.com`) and role `github-ecr-push-role` pinned to `refs/heads/main` and scoped strictly to the `equipment-api` & `equipment-web` ARNs.
   - Add `AWS_ROLE_ARN` and `AWS_REGION` to GitHub Actions Secrets and run `.github/workflows/push-ecr.yml` to build & push both images.
4. **Provision Amazon RDS (MySQL 8.4 LTS):** Create DB Subnet Group across both Private Subnets, then launch `equipment-db` (`Free tier`, `Self managed`, `db.t3.micro`/`db.t4g.micro`, `20 GiB`, **Public access: No**, `rds-sg`, initial DB `equipment_db`, 1-day automated backups).
5. **Launch & Configure EC2:** Launch Amazon Linux 2023 `t3.micro` (`x86_64`, `20 GiB gp3`) in a Public Subnet with `ec2-sg` and `equipment-ec2-role`. SSH in, install Docker, Git, and Docker Compose v2.
6. **Pull & Run Stack:** Clone this repository, populate `.env` from `.env.example`, uncomment the `awslogs` logging blocks in `docker-compose.yml`, authenticate Docker to ECR via `equipment-ec2-role`, and run:
   ```bash
   docker compose pull
   docker compose up -d --no-build
   ```
7. **Verify:** Open `http://<EC2_PUBLIC_IP>` (confirm `API & RDS Connected`) and execute all 4 scripts in `scripts/`.

See **[docs/deployment-plan.md](docs/deployment-plan.md)** for full command-by-command details.

### Local Development (Optional — requires Docker)
```bash
cp .env.example .env
# Set DB_PASSWORD and DB_NAME in .env
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build
```
Then open `http://localhost`.

---

## Testing & Evidence Suite

| Category | Script | Where to Run | What It Proves |
| :--- | :--- | :--- | :--- |
| **Functionality** | `bash scripts/test-functionality.sh http://<EC2_PUBLIC_IP>` | Workstation or EC2 | Health check, UI `/`, full CRUD, filtering, borrow validation & return reset |
| **Data Persistence** | `bash scripts/test-persistence.sh` | EC2 host | Data created before `docker compose restart` persists in Amazon RDS |
| **Security** | `bash scripts/test-security.sh <EC2_PUBLIC_IP> <RDS_ENDPOINT>` | Workstation | Port `3000` & RDS `3306` unreachable publicly; malformed JSON/enums return `400`; SQLi safe |
| **Failure & Recovery** | `bash scripts/test-recovery.sh` | EC2 host | Abrupt SIGKILL crash of `equipment-api` auto-recovers via `restart: always` + DB retry |

---

## Security Highlights

- **Zero hardcoded secrets & zero static AWS keys:** DB credentials are injected via `.env` (excluded in `.gitignore`), EC2 uses a pull-only IAM Role (`AmazonEC2ContainerRegistryReadOnly` + `CloudWatchAgentServerPolicy`), and GitHub Actions uses short-lived **OIDC** tokens scoped exclusively to `equipment-api` and `equipment-web` ECR ARNs.
- **Least-privilege networking:** `ec2-sg` exposes only HTTP `80` and SSH `22` (My IP); `equipment-api` port `3000` is internal-only; `rds-sg` permits TCP `3306` solely from `ec2-sg` with RDS `Public access: No`.
- **SQL injection & input protection:** All queries use `mysql2` parameterized placeholders (`?`) with strict enum, date, and JSON validation.

---

## AWS Resource Cleanup (Avoid Charges)

After capturing testing evidence and recording the demo video, remove all billable resources in order (see [docs/deployment-plan.md#8-aws-resource-cleanup-checklist](docs/deployment-plan.md#8-aws-resource-cleanup-checklist)):
1. **Delete RDS** (`equipment-db`) — uncheck final snapshot & automated backup retention.
2. **Terminate EC2** (`equipment-app-ec2`) — confirm 20 GiB EBS volume deletion.
3. **Delete ECR repositories** (`equipment-api` and `equipment-web`).
4. **Delete CloudWatch Log Groups** (`/university-equipment/api`, `/university-equipment/web`).
5. **Audit VPC & IAM:** Confirm 0 NAT Gateways, 0 Elastic IPs, and 0 unattached EBS volumes; delete `github-ecr-push-role` and `equipment-ec2-role`.
