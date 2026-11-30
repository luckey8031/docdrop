# Backup, Recovery & Rollback Guide

## 1. Create a Logical Backup Snapshot
```bash
DATABASE_URL=postgres://clinic:clinicpass@localhost:5432/clinic_os node scripts/backup-restore.mjs backup
```
Snapshots are saved to `.data/backups/snapshot-<timestamp>.json`. For full PostgreSQL binary dumps:
```bash
docker exec docdrop-db-1 pg_dump -U clinic clinic_os > backup_$(date +%Y%m%d).sql
```

## 2. Restore from SQL Dump
```bash
cat backup_YYYYMMDD.sql | docker exec -i docdrop-db-1 psql -U clinic -d clinic_os
```

## 3. Verify Applied Migrations
```bash
DATABASE_URL=postgres://clinic:clinicpass@localhost:5432/clinic_os node scripts/backup-restore.mjs verify-migrations
```

## 4. Per-Clinic Integration Rollback
To disable live WhatsApp, Exotel, or Wispr sidecar for a clinic while keeping 100% manual operations running:
1. Unset `WHATSAPP_ACCESS_TOKEN`, `EXOTEL_ACCOUNT_SID`, or `WISPR_RUNTIME_URL`.
2. Restart the app — Reception, Doctor, Pharmacy, and Patient QR intake continue operating locally on PostgreSQL 16 with zero downtime.
