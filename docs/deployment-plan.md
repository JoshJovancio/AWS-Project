# Deployment Plan — AWS (Track B: Containers)

This document defines the reproducible procedure for provisioning AWS infrastructure, building and pushing both container images (`equipment-api` and `equipment-web`) to Amazon ECR via GitHub Actions, deploying the pull-only multi-container stack on Amazon EC2, executing verification tests, and removing all billable resources after evaluation.

---

## 1. VPC, Subnets, and Security Groups

1. Provision a VPC via **VPC Console → Create VPC → VPC and more**:
   - **Name tag auto-generation:** `equipment`
   - **IPv4 CIDR block:** `10.0.0.0/16`
   - **Number of Availability Zones (AZs):** `2`
   - **Number of public subnets:** `1` (routed `0.0.0.0/0` to an Internet Gateway)
   - **Number of private subnets:** `2` (no route to Internet Gateway)
   - **NAT gateways:** `None` *(avoids hourly charges; unnecessary for this architecture)*
   - **VPC endpoints:** `None`
   - **DNS options:** Enable both DNS hostnames and DNS resolution.
2. Create the **EC2 Security Group (`ec2-sg`)** inside `equipment-vpc`:
   - **Inbound:**
     - `HTTP` (TCP `80`) — Source: `0.0.0.0/0`
     - `SSH` (TCP `22`) — Source: Administrator IP (`My IP`)
     - *(Port `3000` must remain closed externally.)*
   - **Outbound:** All traffic (`0.0.0.0/0`).
3. Create the **RDS Security Group (`rds-sg`)** inside `equipment-vpc`:
   - **Inbound:**
     - `MySQL/Aurora` (TCP `3306`) — Source: **`ec2-sg`** (Security Group ID)
   - **Outbound:** All traffic (`0.0.0.0/0`).

---

## 2. IAM Configuration (Least Privilege)

### 2.1 EC2 Instance Role (`equipment-ec2-role` — Pull-Only & Log Push)
1. Navigate to **IAM → Roles → Create role**.
2. Select **Trusted entity type:** `AWS service` and **Use case:** `EC2`.
3. Attach the following least-privilege managed policies:
   - `AmazonEC2ContainerRegistryReadOnly` *(pull-only access to Amazon ECR)*
   - `CloudWatchAgentServerPolicy` *(grants `logs:CreateLogGroup`, `logs:CreateLogStream`, and `logs:PutLogEvents` without destructive delete permissions)*
4. Assign the role name `equipment-ec2-role` and create the role.

### 2.2 CI/CD Image Push User (`github-ecr-pusher` — For GitHub Actions)
1. Navigate to **IAM → Users → Create user**:
   - **User name:** `github-ecr-pusher` (console access not required)
   - Attach policy directly: `AmazonEC2ContainerRegistryPowerUser`
2. Open the created user → **Security credentials → Create access key** (use case: *Third-party service* / *Other*).
3. Store the generated credentials exclusively in **GitHub Repository → Settings → Secrets and variables → Actions** (never in Git):
   - `AWS_ACCESS_KEY_ID`
   - `AWS_SECRET_ACCESS_KEY`
   - `AWS_REGION` (e.g., `us-east-1` or `ap-southeast-1`)

---

## 3. Database Provisioning (Amazon RDS MySQL 8.4 LTS)

1. Navigate to **RDS → Subnet groups → Create DB subnet group**:
   - **Name:** `equipment-rds-subnet-group`
   - **VPC:** `equipment-vpc`
   - **Subnets:** Select both **Private Subnets** across two Availability Zones.
2. Create a new database instance:
   - **Engine:** **MySQL 8.4 LTS** *(avoids MySQL 8.0 Extended Support surcharges; natively supported by `mysql2`)*
   - **Template:** Free Tier (`db.t4g.micro` or `db.t3.micro`, Single-AZ, 20 GiB storage)
   - **DB instance identifier:** `equipment-db`
   - **Master username:** `admin`
   - **Master password:** Strong password (stored exclusively in `.env` on EC2; never committed to Git)
   - **Storage:** `20 GiB` (`gp2` or `gp3`); disable *Enable storage autoscaling*
   - **Connectivity:**
     - **VPC:** `equipment-vpc`
     - **DB subnet group:** `equipment-rds-subnet-group`
     - **Public access:** `No`
     - **VPC security group:** `rds-sg` (remove `default`)
   - **Monitoring:** Disable *Performance Insights* and *Enhanced Monitoring*
   - **Additional configuration → Initial database name:** `equipment_db`
3. Wait until status reaches **Available**, then record the RDS **Endpoint**.

---

## 4. Container Registry (Amazon ECR) & CI/CD Image Push

1. Navigate to **Amazon ECR → Repositories → Create repository** and create **two private repositories**:
   - `equipment-api`
   - `equipment-web`
2. Record the registry URI prefix: `<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com`.
3. In GitHub, open the **Actions** tab → select **Build and Push Container Images to Amazon ECR** → click **Run workflow** (branch `main`).
4. Confirm both `equipment-api:latest` and `equipment-web:latest` appear in Amazon ECR.

---

## 5. Application Host Provisioning (Amazon EC2)

1. Navigate to **EC2 → Launch instance**:
   - **Name:** `equipment-app-ec2`
   - **AMI:** Amazon Linux 2023 (`64-bit (x86)`, Free Tier eligible)
   - **Instance type:** `t3.micro` or `t2.micro` (Free Tier eligible)
   - **Key pair:** Create/select a `.pem` key pair (stored outside the Git repository)
   - **Network settings:** `equipment-vpc`, **Public Subnet**, **Auto-assign public IP: Enable**, Security Group: `ec2-sg`
   - **Configure storage:** `20 GiB gp3` *(within the 30 GiB Free Tier EBS allowance; prevents disk exhaustion)*
   - **Advanced details → IAM instance profile:** `equipment-ec2-role`
2. Connect via SSH:
   ```bash
   ssh -i <KEY_PAIR>.pem ec2-user@<EC2_PUBLIC_IP>
   ```
3. Install Docker Engine, Git, and the Docker Compose v2 plugin:
   ```bash
   sudo dnf update -y
   sudo dnf install -y docker git
   sudo systemctl enable --now docker
   sudo usermod -aG docker ec2-user

   mkdir -p ~/.docker/cli-plugins
   curl -SL https://github.com/docker/compose/releases/latest/download/docker-compose-linux-x86_64 \
     -o ~/.docker/cli-plugins/docker-compose
   chmod +x ~/.docker/cli-plugins/docker-compose
   ```
4. Reconnect via SSH (`exit`, then SSH again) so the `docker` group membership takes effect.

---

## 6. Pull-Only Stack Deployment on EC2

Execute the following commands on the EC2 instance:

```bash
# 1. Clone the repository
git clone https://github.com/<GITHUB_USERNAME>/<REPO_NAME>.git
cd <REPO_NAME>

# 2. Configure runtime environment variables
cp .env.example .env
nano .env
# Populate DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, ECR_REGISTRY, and AWS_REGION.
# Uncomment the `logging:` blocks in docker-compose.yml to enable CloudWatch Logs.

# 3. Authenticate Docker to Amazon ECR (read-only via equipment-ec2-role)
source .env
aws ecr get-login-password --region "$AWS_REGION" | \
  docker login --username AWS --password-stdin "$ECR_REGISTRY"

# 4. Pull both pre-built images from Amazon ECR and start the stack
docker compose pull
docker compose up -d --no-build

# 5. Verify running containers
docker ps
```

Verify the live dashboard at `http://<EC2_PUBLIC_IP>` and confirm the **API & RDS Connected** indicator.

---

## 7. Automated Verification & Evidence Capture

Execute the verification scripts and retain terminal outputs and AWS Console screenshots:

1. **Functionality (from local workstation or EC2):**
   ```bash
   bash scripts/test-functionality.sh http://<EC2_PUBLIC_IP>
   ```
2. **Data Persistence (on EC2):**
   ```bash
   bash scripts/test-persistence.sh
   ```
3. **Security & Network Isolation (from local workstation):**
   ```bash
   bash scripts/test-security.sh <EC2_PUBLIC_IP> <RDS_ENDPOINT>
   ```
4. **Failure & Automatic Recovery (on EC2):**
   ```bash
   bash scripts/test-recovery.sh
   ```

Additional AWS Console evidence to capture:
- `ec2-sg` and `rds-sg` inbound rules, and RDS `Publicly accessible: No` with engine `MySQL 8.4`.
- Amazon ECR repositories (`equipment-api` and `equipment-web`) showing pushed `latest` images.
- `equipment-ec2-role` showing `AmazonEC2ContainerRegistryReadOnly` and `CloudWatchAgentServerPolicy`.
- Amazon CloudWatch Logs (`/university-equipment/api`) showing live HTTP request and `/health` logs.

---

## 8. AWS Resource Cleanup Checklist

After capturing testing evidence and recording the demo video, remove all billable resources and temporary identities in the following order:

1. **Amazon RDS (`equipment-db`):** Delete the DB instance; uncheck **Create final snapshot** and **Retain automated backups**.
2. **Amazon EC2 (`equipment-app-ec2`):** Terminate the instance and confirm deletion of its 20 GiB EBS root volume.
3. **Amazon ECR:** Delete both repositories (`equipment-api` and `equipment-web`) including stored images.
4. **Amazon CloudWatch Logs:** Delete log groups `/university-equipment/api` and `/university-equipment/web`.
5. **VPC Billing Audit:** Confirm zero NAT Gateways, zero Elastic IPs, and zero unattached EBS volumes remain.
6. **IAM & Security Groups:** Delete IAM user `github-ecr-pusher` (revoking its access key), delete `equipment-ec2-role`, and remove `rds-sg`, `ec2-sg`, and `equipment-rds-subnet-group` once EC2 and RDS deletion completes.
