# Deployment Plan — AWS (Track B: Containers)

This document defines the reproducible procedure for provisioning AWS infrastructure, building and pushing the `equipment-api` container image to Amazon ECR, deploying the multi-container stack on Amazon EC2, executing verification tests, and removing all billable resources after evaluation.

---

## 1. VPC, Subnets, and Security Groups

1. Provision or select a VPC containing:
   - **One Public Subnet** routed (`0.0.0.0/0`) to an **Internet Gateway (IGW)**.
   - **Two Private Subnets** across two distinct Availability Zones (e.g., `us-east-1a` and `us-east-1b`) with no route to the Internet Gateway.
   - **Cost Control:** Do not provision a NAT Gateway; it is unnecessary for this architecture and incurs hourly charges.
2. Create the **EC2 Security Group (`ec2-sg`)**:
   - **Inbound:**
     - `HTTP` (TCP `80`) — Source: `0.0.0.0/0`
     - `SSH` (TCP `22`) — Source: Administrator IP (`My IP`)
     - *(Port `3000` must remain closed externally.)*
   - **Outbound:** All traffic (`0.0.0.0/0`).
3. Create the **RDS Security Group (`rds-sg`)**:
   - **Inbound:**
     - `MySQL/Aurora` (TCP `3306`) — Source: **`ec2-sg`** (Security Group ID)
   - **Outbound:** All traffic (`0.0.0.0/0`).

---

## 2. IAM Role for EC2 (Least Privilege)

1. Navigate to **IAM → Roles → Create role**.
2. Select **Trusted entity type:** `AWS service` and **Use case:** `EC2`.
3. Attach the following managed policies:
   - `AmazonEC2ContainerRegistryPowerUser` *(enables image push/pull with Amazon ECR; may be reduced to `AmazonEC2ContainerRegistryReadOnly` after the initial image push)*
   - `CloudWatchLogsFullAccess` *(enables Docker's `awslogs` driver to create log groups/streams and transmit container logs)*
4. Assign the role name `equipment-ec2-role` and create the role.

---

## 3. Database Provisioning (Amazon RDS MySQL)

1. Navigate to **RDS → Subnet groups → Create DB subnet group**:
   - **Name:** `equipment-rds-subnet-group`
   - **Subnets:** Select both **Private Subnets** across two Availability Zones.
2. Create a new database instance:
   - **Engine:** MySQL (`8.0.x`)
   - **Template:** Free Tier (`db.t3.micro` or `db.t4g.micro`, Single-AZ, 20 GB storage)
   - **DB instance identifier:** `equipment-db`
   - **Master username:** `admin`
   - **Master password:** Strong password (stored exclusively in `.env` on EC2; never committed to Git)
   - **Connectivity:**
     - **VPC:** Target VPC
     - **DB subnet group:** `equipment-rds-subnet-group`
     - **Public access:** `No`
     - **VPC security group:** `rds-sg` (remove `default`)
   - **Additional configuration → Initial database name:** `equipment_db`
3. Wait until the instance status reaches **Available**, then record the RDS **Endpoint**.

---

## 4. Container Registry (Amazon ECR)

1. Navigate to **Amazon ECR → Create repository**:
   - **Visibility:** Private
   - **Repository name:** `equipment-api`
2. Record the registry URI prefix: `<ACCOUNT_ID>.dkr.ecr.<REGION>.amazonaws.com`.

---

## 5. Application Host Provisioning (Amazon EC2)

1. Navigate to **EC2 → Launch instance**:
   - **Name:** `equipment-app-ec2`
   - **AMI:** Amazon Linux 2023 (Free Tier eligible)
   - **Instance type:** `t2.micro` or `t3.micro` (Free Tier eligible)
   - **Key pair:** Select or create a `.pem` key pair (never commit `.pem` files to Git)
   - **Network settings:** Target VPC, **Public Subnet**, **Auto-assign public IP: Enable**, Security Group: `ec2-sg`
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

## 6. Image Build, ECR Push, and Stack Deployment

Execute the following commands on the EC2 instance:

```bash
# 1. Clone the repository
git clone https://github.com/<GITHUB_USERNAME>/<REPO_NAME>.git
cd <REPO_NAME>

# 2. Configure runtime environment variables
cp .env.example .env
nano .env
# Populate DB_HOST, DB_USER, DB_PASSWORD, DB_NAME, ECR_REGISTRY, and AWS_REGION.
# Optionally uncomment the `logging:` blocks in docker-compose.yml to enable CloudWatch Logs.

# 3. Authenticate Docker to Amazon ECR via the attached IAM Role
source .env
aws ecr get-login-password --region "$AWS_REGION" | \
  docker login --username AWS --password-stdin "$ECR_REGISTRY"

# 4. Build and push the equipment-api image to Amazon ECR
docker build -t "${ECR_REGISTRY}/equipment-api:latest" ./api
docker push "${ECR_REGISTRY}/equipment-api:latest"

# 5. Start the multi-container stack (pulls equipment-api from ECR and builds equipment-web)
docker compose up -d --build equipment-web
docker compose up -d equipment-api

# 6. Verify running containers
docker ps
```

Verify the live dashboard at `http://<EC2_PUBLIC_IP>` and confirm the **API & RDS Connected** status indicator.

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
- `ec2-sg` and `rds-sg` inbound rules, and RDS `Publicly accessible: No`.
- Amazon ECR `equipment-api` repository showing the pushed `latest` image.
- Amazon CloudWatch Logs (`/university-equipment/api`) showing live HTTP request and `/health` logs.

---

## 8. AWS Resource Cleanup Checklist

After capturing testing evidence and recording the demo video, remove all billable resources in the following order:

1. **Amazon RDS (`equipment-db`):** Delete the DB instance; uncheck **Create final snapshot** and **Retain automated backups**.
2. **Amazon EC2 (`equipment-app-ec2`):** Terminate the instance and confirm deletion of its attached EBS root volume.
3. **Amazon ECR (`equipment-api`):** Delete the repository and stored images.
4. **Amazon CloudWatch Logs:** Delete log groups `/university-equipment/api` and `/university-equipment/web`.
5. **VPC Billing Audit:** Confirm zero NAT Gateways, zero Elastic IPs, and zero unattached EBS volumes remain.
6. **IAM & Security Groups (Optional):** Delete `equipment-ec2-role`, `rds-sg`, `ec2-sg`, and `equipment-rds-subnet-group` after EC2 and RDS deletion completes.
