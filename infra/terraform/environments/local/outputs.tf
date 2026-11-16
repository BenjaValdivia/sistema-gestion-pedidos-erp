# Mostramos los nombres y ARNs(Amazon Resource Name) generados al terminar el depsliegue

output "bronze_bucket_name" {
  value = aws_s3_bucket.datalake_bronze.id
}

output "silver_bucket_name" {
  value = aws_s3_bucket.datalake_silver.id
}

output "gold_bucket_name" {
  value = aws_s3_bucket.datalake_gold.id
}

output "iam_role_arn" {
  value = aws_iam_role.datalake_access_role.arn
}