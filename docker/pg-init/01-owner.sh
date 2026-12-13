#!/bin/sh
# Create the app owner the way managed hosts (Render) do: LOGIN, CREATEROLE, not superuser, no
# BYPASSRLS, owner of its own database. Runs once, on an empty data volume.
set -e
psql -v ON_ERROR_STOP=1 -U postgres <<SQL
CREATE ROLE medbridge_review LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD '${MB_OWNER_PASSWORD}';
CREATE DATABASE medbridge_review OWNER medbridge_review;
SQL
