# Definimos la arquitectura por capas (Bronze / Silver / Gold) en S3 y un rol IAM para los servicios de ingesta y Databricks

# 1. Buckets S3 para Arquitectura Medallion (Lakehouse)
resource "aws_s3_bucket" "datalake_bronze" {
  bucket = "erp-datalake-bronze-local"
}

resource "aws_s3_bucket" "datalake_silver" {
  bucket = "erp-datalake-silver-local"
}

resource "aws_s3_bucket" "datalake_gold" {
  bucket = "erp-datalake-gold-local"
}

# 2. Rol IAM para que los microservicios y Databricks accedan al Data Lake
resource "aws_iam_role" "datalake_access_role" {
  name = "erp-datalake-access-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Principal = {
          Service = "ec2.amazonaws.com"
        }
      }
    ]
  })
}

resource "aws_iam_role_policy" "datalake_s3_policy" {
  name = "erp-datalake-s3-policy"
  role = aws_iam_role.datalake_access_role.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:ListBucket"
        ]
        Resource = [
          aws_s3_bucket.datalake_bronze.arn,
          "${aws_s3_bucket.datalake_bronze.arn}/*",
          aws_s3_bucket.datalake_silver.arn,
          "${aws_s3_bucket.datalake_silver.arn}/*",
          aws_s3_bucket.datalake_gold.arn,
          "${aws_s3_bucket.datalake_gold.arn}/*"
        ]
      }
    ]
  })
}