# Deploying TripSplit on AWS

This guide uses a small, low-cost setup that a single developer can run and
explain:

```
            ┌──────────── CloudFront (HTTPS, app.example.com) ────────────┐
Browser ──► │  S3 bucket: tripsplit-web (private, Origin Access Control)  │
            └─────────────────────────────────────────────────────────────┘
   │
   └─ API calls ─► api.example.com ─► EC2 (Docker: gunicorn + Django)
                                         │            │
                                         │            └─► S3 bucket: tripsplit-receipts (private)
                                         │                 presigned GET URLs, 10 min expiry
                                         └─► RDS PostgreSQL 16 (optional; or Postgres in Docker on the EC2 host)
```

Region used below: `ap-south-1` (Mumbai). Replace `example.com` with your own
domain. Every command uses the AWS CLI v2 with an admin profile configured.

---

## 1. Receipt storage: a private S3 bucket

```bash
aws s3api create-bucket --bucket tripsplit-receipts-<suffix> \
  --region ap-south-1 --create-bucket-configuration LocationConstraint=ap-south-1

# Keep it private: block every form of public access.
aws s3api put-public-access-block --bucket tripsplit-receipts-<suffix> \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# Encrypt at rest and expire abandoned receipt photos after a year (optional).
aws s3api put-bucket-encryption --bucket tripsplit-receipts-<suffix> \
  --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
```

How the app uses it (`backend/config/settings.py`):

* `USE_S3=1` switches Django's default storage to `storages.backends.s3.S3Storage`.
* `default_acl=None` means objects inherit the bucket's private setting.
* `querystring_auth=True` with `querystring_expire=600` means `receipt.image.url`
  returns a **presigned URL** that works for 10 minutes. The browser never sees
  a permanent public link to someone's receipt.
* Uploads are validated with Pillow (real JPEG/PNG/WebP, ≤ 8 MB) before they
  are saved.

## 2. IAM role for the API server

Create a role for EC2 with this inline policy. Credentials are fetched
automatically by boto3, so **no access keys go in `.env`**.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::tripsplit-receipts-<suffix>/receipts/*"
    },
    {
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::tripsplit-receipts-<suffix>"
    }
  ]
}
```

```bash
aws iam create-role --role-name tripsplit-api \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam put-role-policy --role-name tripsplit-api --policy-name receipts-s3 --policy-document file://receipts-policy.json
aws iam create-instance-profile --instance-profile-name tripsplit-api
aws iam add-role-to-instance-profile --instance-profile-name tripsplit-api --role-name tripsplit-api
```

## 3. Database

**Option A: RDS (recommended for anything real).**

```bash
aws rds create-db-instance --db-instance-identifier tripsplit-db \
  --engine postgres --engine-version 16 --db-instance-class db.t4g.micro \
  --allocated-storage 20 --master-username tripsplit --master-user-password '<strong-password>' \
  --db-name trip_split --no-publicly-accessible --backup-retention-period 7 \
  --vpc-security-group-ids <rds-sg-id>
```

Allow inbound 5432 on `<rds-sg-id>` **only from the EC2 security group**. Then:
`DATABASE_URL=postgres://tripsplit:<password>@<rds-endpoint>:5432/trip_split`.

**Option B: Postgres in Docker on the EC2 host.** This is cheaper for a demo.
Reuse the `db` service from `docker-compose.yml` and back up the volume
yourself.

## 4. API on EC2 with Docker

1. Launch an instance: Amazon Linux 2023, `t4g.small` (ARM) or `t3.small`,
   attach the `tripsplit-api` instance profile. Its security group should allow
   80/443 from anywhere and 22 only from your IP (or use SSM Session Manager
   and skip SSH entirely).
2. Install Docker:

   ```bash
   sudo dnf install -y docker git && sudo systemctl enable --now docker
   sudo usermod -aG docker ec2-user   # log out and back in
   ```

3. Build and run the API image:

   ```bash
   git clone https://github.com/ilakkiya10/trip-split.git && cd trip-split/backend
   docker build -t tripsplit-api .
   cat > /home/ec2-user/tripsplit.env <<'EOF'
   DEBUG=0
   SECRET_KEY=<python -c "import secrets; print(secrets.token_urlsafe(50))">
   ALLOWED_HOSTS=api.example.com
   CSRF_TRUSTED_ORIGINS=https://api.example.com
   CORS_ALLOWED_ORIGINS=https://app.example.com
   DATABASE_URL=postgres://tripsplit:<password>@<rds-endpoint>:5432/trip_split
   ANTHROPIC_API_KEY=<key>
   ANTHROPIC_MODEL=claude-sonnet-4-5
   USE_S3=1
   AWS_STORAGE_BUCKET_NAME=tripsplit-receipts-<suffix>
   AWS_S3_REGION_NAME=ap-south-1
   EOF
   docker run -d --name tripsplit-api --restart unless-stopped \
     --env-file /home/ec2-user/tripsplit.env -p 127.0.0.1:8000:8000 tripsplit-api
   ```

   The container runs `migrate` and then gunicorn on start.
   Create an admin user with:
   `docker exec -it tripsplit-api python manage.py createsuperuser`.

4. Put HTTPS in front with Caddy, which issues Let's Encrypt certificates
   automatically:

   ```bash
   sudo dnf install -y caddy   # or run the caddy Docker image
   echo 'api.example.com {
     reverse_proxy 127.0.0.1:8000
   }' | sudo tee /etc/caddy/Caddyfile
   sudo systemctl enable --now caddy
   ```

   Point an `A` record for `api.example.com` at the instance's Elastic IP.
   For a more managed setup, use an Application Load Balancer with an ACM
   certificate instead of Caddy.

   For better secret handling, store the env values in **SSM Parameter Store**
   and render `tripsplit.env` at boot instead of keeping them on disk.

## 5. Frontend on S3 + CloudFront

```bash
# Build with the production API URL baked in (Vite inlines env vars at build time).
cd frontend && npm ci && VITE_API_URL=https://api.example.com/api npm run build

aws s3api create-bucket --bucket tripsplit-web-<suffix> --region ap-south-1 \
  --create-bucket-configuration LocationConstraint=ap-south-1
aws s3 sync dist/ s3://tripsplit-web-<suffix>/ --delete \
  --cache-control "public,max-age=31536000,immutable" --exclude index.html
aws s3 cp dist/index.html s3://tripsplit-web-<suffix>/index.html --cache-control "no-cache"
```

CloudFront distribution (console steps):

1. **Origin**: the `tripsplit-web-<suffix>` bucket's REST endpoint, with
   **Origin Access Control (OAC)**. Let CloudFront update the bucket policy so
   only the distribution can read it. The bucket stays private.
2. **Default root object**: `index.html`.
3. **Custom error responses**: map 403 and 404 to `/index.html` with status
   200, so React Router deep links like `/trips/12/settle` work.
4. **Viewer protocol**: redirect HTTP to HTTPS. Use an ACM certificate for
   `app.example.com`. CloudFront certificates must be issued in **us-east-1**.
5. Add a `CNAME`/alias record for `app.example.com` pointing to the
   distribution.

After each deploy, invalidate the cached HTML:

```bash
aws cloudfront create-invalidation --distribution-id <id> --paths /index.html
```

## 6. Checklist

- [ ] `DEBUG=0` and a long random `SECRET_KEY`
- [ ] `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` and `CSRF_TRUSTED_ORIGINS` set to the real domains
- [ ] Receipts bucket private, with Block Public Access on; the API uses an instance role, not access keys
- [ ] RDS not publicly accessible; its security group only allows the API instance
- [ ] HTTPS on both domains
- [ ] Automated RDS backups (7 days) enabled
- [ ] CloudWatch agent or `docker logs` shipping set up for gunicorn logs
- [ ] Optional: a GitHub Actions deploy job that builds the image, pushes it to ECR and restarts the container over SSM

## Cost (rough, on-demand, Mumbai)

`t4g.small` EC2 (~$12/mo) + `db.t4g.micro` RDS (~$15/mo) + S3/CloudFront
(cents at portfolio traffic). Using Postgres in Docker on EC2 instead of RDS
brings this to roughly $12/month. Anthropic API usage is billed separately,
per receipt scanned.
