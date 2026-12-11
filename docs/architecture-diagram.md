# As-Built Architecture & Design Trade-Offs

## 1. As-Built AWS Architecture (Track B: Containers)

```mermaid
flowchart LR
    Admin["Administrator Browser / curl"] -->|"HTTP :80"| IGW["Internet Gateway"]
    GHA["GitHub Actions CI/CD<br/>Builds Linux/amd64 Images"] -.->|"docker push<br/>(GitHub OIDC — Scoped ARNs)"| ECR["Amazon ECR (Private)<br/>equipment-api:latest<br/>equipment-web:latest"]

    subgraph AWS["AWS Cloud (VPC)"]
        subgraph PubSub["Public Subnets (2 AZs — IGW)"]
            EC2SG["EC2 Security Group<br/>Inbound: HTTP :80 (0.0.0.0/0)<br/>Inbound: SSH :22 (My IP)<br/>Port :3000 Blocked"]
            subgraph EC2["Amazon EC2 (Amazon Linux 2023, 20 GiB gp3)<br/>Docker Engine + Docker Compose<br/>IAM Role: equipment-ec2-role (Pull-Only)"]
                Web["Container 2: equipment-web<br/>React SPA + Nginx Reverse Proxy<br/>Host :80 -> Container :80<br/>restart: always"]
                Api["Container 1: equipment-api<br/>Node.js + Express REST API<br/>Internal Port :3000 only<br/>restart: always"]
                Web -->|"Docker Bridge Network<br/>/equipment & /health -> :3000"| Api
            end
            IGW --> EC2SG --> Web
        end

        subgraph PrivSub["Private Subnets (2 AZs — No Public Access)"]
            RDSSG["RDS Security Group<br/>Inbound: TCP :3306<br/>Source: ec2-sg ONLY"]
            RDS[("Amazon RDS MySQL 8.4 LTS<br/>Database: equipment_db<br/>Public Access: No")]
            RDSSG --> RDS
        end

        Api -->|"MySQL TCP :3306<br/>Parameterized SQL"| RDSSG
    end

    ECR -.->|"docker pull only<br/>(ECR ReadOnly)"| EC2
    EC2 -.->|"awslogs driver<br/>(CloudWatchAgentServerPolicy)"| CW["Amazon CloudWatch Logs<br/>/university-equipment/api<br/>/university-equipment/web"]
```

---

## 2. Evolution from Week 12 Design to Final As-Built System

| Component | Week 12 Plan | Final As-Built Implementation |
| :--- | :--- | :--- |
| **Web Frontend (`equipment-web`)** | Planned placeholder on Nginx | Full responsive React + TypeScript Admin Dashboard built via multi-stage Nginx Alpine image and stored in ECR |
| **Backend API (`equipment-api`)** | Basic CRUD without retry/validation | Full CRUD + `GET /equipment/:id` + filtering + borrowing/return rules + DB startup retry + structured logging + graceful shutdown |
| **Database Engine** | MySQL 8.0 | **Amazon RDS MySQL 8.4 LTS** (avoids MySQL 8.0 Extended Support surcharges; natively compatible with `mysql2` and `caching_sha2_password`) |
| **Container Registry & Build** | Cloud9 + single ECR repository | **GitHub Actions** builds & pushes both `equipment-api` and `equipment-web` to private Amazon ECR repositories; EC2 pulls read-only |
| **IAM Permissions** | Generic Lab credentials | Least-privilege EC2 IAM Role (`equipment-ec2-role`: `AmazonEC2ContainerRegistryReadOnly` + `CloudWatchAgentServerPolicy`) and keyless GitHub OIDC role (`github-ecr-push-role`) scoped strictly to `equipment-api` and `equipment-web` ARNs |
| **Container Logging** | CloudWatch Logs (Planned) | Docker `awslogs` driver shipping structured request and error logs to Amazon CloudWatch Logs |

---

## 3. AWS Services Used

| AWS Service | Role in Architecture | Security / Cost Configuration |
| :--- | :--- | :--- |
| **Amazon VPC** | Network isolation with 2 Public Subnets and 2 Private Subnets across 2 AZs | Internet Gateway for Public Subnets only; no NAT Gateway |
| **Amazon EC2** | Pulls and runs `equipment-web` and `equipment-api` via Docker Compose | `t3.micro` (2 vCPUs, x86_64, 20 GiB `gp3` EBS, Free Tier), `ec2-sg` allows only `:80` and `:22` (My IP) |
| **Amazon RDS (MySQL 8.4 LTS)** | Managed persistent relational database for the `equipment` table | `db.t4g.micro` / `db.t3.micro` (Free Tier, zero Extended Support fee, 1-day automated backups), Private Subnets, **Public Access: No**, `rds-sg` allows `:3306` from `ec2-sg` only |
| **Amazon ECR** | Private Docker image registry storing `equipment-api` and `equipment-web` | Two private repositories; pushed via keyless GitHub OIDC, pulled read-only by EC2 via IAM Role |
| **AWS IAM** | Least-privilege identity & access control (zero static AWS keys) | `equipment-ec2-role` (`AmazonEC2ContainerRegistryReadOnly` + `CloudWatchAgentServerPolicy`); `github-ecr-push-role` (GitHub OIDC, scoped only to `equipment-api` and `equipment-web` ARNs) |
| **Amazon CloudWatch Logs** | Centralized container log collection for monitoring and troubleshooting | Receives `stdout`/`stderr` request & health logs via Docker `awslogs` driver |

---

## 4. Architectural Design Decisions & Trade-Offs

### Why Pull-Only EC2 + GitHub Actions Build Instead of Building on EC2?
- **Security (Least Privilege):** EC2 only needs `AmazonEC2ContainerRegistryReadOnly` (pull-only), strictly separating build/push credentials from the runtime host.
- **Reliability:** Compiling React/Vite bundles and Docker layers on a 1 GiB RAM `t3.micro` risks out-of-memory failures. Offloading builds to GitHub Actions keeps EC2 lightweight and focused exclusively on serving traffic.

### Why Amazon RDS MySQL 8.4 LTS Instead of MySQL 8.0?
- Standard support for RDS MySQL 8.0 ended on July 31, 2026, triggering automatic AWS Extended Support charges. Selecting **MySQL 8.4 LTS** eliminates Extended Support fees while remaining fully compatible with `mysql2` (`caching_sha2_password`).

### Why EC2 + Docker Compose (Track B) Instead of Serverless or ECS/EKS?
- **Pros:** Relational MySQL fits structured equipment and borrowing rules naturally; zero cold starts; stays within AWS Free Tier without EKS control-plane fees or ALB/NAT Gateway costs.
- **Trade-Off:** Single-node container host without multi-AZ auto-scaling. Mitigated at the container level via `restart: always` + DB connection retry logic, and at the data tier via managed Amazon RDS.

### Why Nginx Reverse Proxy and No NAT Gateway?
- **Nginx Reverse Proxy:** Keeps `equipment-api` port `3000` strictly internal (`expose: ["3000"]` on a private Docker bridge network) while exposing only port `80`.
- **No NAT Gateway:** EC2 reaches ECR and CloudWatch through the Public Subnet Internet Gateway, while RDS sits in Private Subnets and requires zero outbound internet access — avoiding ~$33/month in NAT Gateway charges.
