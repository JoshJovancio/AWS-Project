# As-Built Architecture & Design Trade-Offs

## 1. As-Built AWS Architecture (Track B: Containers)

```mermaid
flowchart LR
    Admin["Administrator Browser / curl"] -->|"HTTP :80"| IGW["Internet Gateway"]

    subgraph AWS["AWS Cloud (VPC)"]
        subgraph PubSub["Public Subnet"]
            EC2SG["EC2 Security Group<br/>Inbound: HTTP :80 (0.0.0.0/0)<br/>Inbound: SSH :22 (My IP)<br/>Port :3000 Blocked"]
            subgraph EC2["Amazon EC2 (Amazon Linux 2023)<br/>Docker Engine + Docker Compose<br/>IAM Role: equipment-ec2-role"]
                Web["Container 2: equipment-web<br/>React SPA + Nginx Reverse Proxy<br/>Host :80 -> Container :80<br/>restart: always"]
                Api["Container 1: equipment-api<br/>Node.js + Express REST API<br/>Internal Port :3000 only<br/>restart: always"]
                Web -->|"Docker Bridge Network<br/>/equipment & /health -> :3000"| Api
            end
            IGW --> EC2SG --> Web
        end

        subgraph PrivSub["Private Subnets (2 AZs — No Public Access)"]
            RDSSG["RDS Security Group<br/>Inbound: TCP :3306<br/>Source: ec2-sg ONLY"]
            RDS[("Amazon RDS MySQL 8<br/>Database: equipment_db<br/>Public Access: No")]
            RDSSG --> RDS
        end

        Api -->|"MySQL TCP :3306<br/>Parameterized SQL"| RDSSG
    end

    ECR["Amazon ECR (Private)<br/>equipment-api:latest"] -.->|"docker push / pull<br/>via IAM Role"| EC2
    EC2 -.->|"awslogs driver<br/>stdout/stderr"| CW["Amazon CloudWatch Logs<br/>/university-equipment/api<br/>/university-equipment/web"]
```

---

## 2. Evolution from Week 12 Design to Final As-Built System

| Component | Week 12 Plan | Final As-Built Implementation |
| :--- | :--- | :--- |
| **Web Frontend (`equipment-web`)** | Planned placeholder on Nginx | Full responsive React + TypeScript Admin Dashboard served via multi-stage Nginx Alpine container |
| **Backend API (`equipment-api`)** | Basic CRUD without retry/validation | Full CRUD + `GET /equipment/:id` + filtering + borrowing/return business rules + DB startup retry + structured logging + graceful shutdown |
| **Container Logging** | CloudWatch Logs (Planned) | Ready-to-enable Docker `awslogs` driver shipping structured request/error logs to CloudWatch Logs |
| **IAM & Build Workflow** | Cloud9 + Learner Lab `LabInstanceProfile` | Least-privilege EC2 IAM Role (`equipment-ec2-role`) with direct EC2 Docker build → ECR push → Compose pull |
| **Verification** | Manual `curl` commands | Automated test scripts (`scripts/test-*.sh`) covering Functionality, Persistence, Security, and Failure/Recovery |

---

## 3. AWS Services Used

| AWS Service | Role in Architecture | Security / Cost Configuration |
| :--- | :--- | :--- |
| **Amazon VPC** | Network isolation with 1 Public Subnet and 2 Private Subnets | Internet Gateway for Public Subnet only; no NAT Gateway required |
| **Amazon EC2** | Runs Docker Engine and Docker Compose for `equipment-web` and `equipment-api` | `t2.micro`/`t3.micro` (Free Tier), `ec2-sg` allows only `:80` and `:22` (My IP) |
| **Amazon RDS (MySQL)** | Managed persistent relational database for the `equipment` table | `db.t3.micro`/`db.t4g.micro` (Free Tier), Private Subnets, **Public Access: No**, `rds-sg` allows `:3306` from `ec2-sg` only |
| **Amazon ECR** | Private Docker image registry storing `equipment-api:latest` | Private repository accessed via EC2 IAM Role (no static AWS keys) |
| **AWS IAM** | Grants EC2 temporary credentials to access ECR and CloudWatch Logs | Least-privilege role (`equipment-ec2-role`) attached as EC2 Instance Profile |
| **Amazon CloudWatch Logs** | Centralized container log collection for monitoring and troubleshooting | Receives `stdout`/`stderr` request & health logs via Docker `awslogs` driver |

