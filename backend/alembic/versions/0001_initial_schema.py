"""Initial OceanMind AI schema.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-15
"""

from alembic import op
import sqlalchemy as sa

revision = "0001_initial_schema"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "datasets",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("dataset_id", sa.String(128), nullable=False),
        sa.Column("product_name", sa.String(256), nullable=False),
        sa.Column("filename", sa.String(256), nullable=False),
        sa.Column("file_path", sa.String(512), nullable=False, unique=True),
        sa.Column("file_size_bytes", sa.Integer(), default=0),
        sa.Column("start_date", sa.String(64), default=""),
        sa.Column("end_date", sa.String(64), default=""),
        sa.Column("variables", sa.Text(), default=""),
        sa.Column("units", sa.Text(), default=""),
        sa.Column("spatial_coverage", sa.String(256), default=""),
        sa.Column("spatial_resolution", sa.String(128), default=""),
        sa.Column("vertical_coverage", sa.String(128), default=""),
        sa.Column("validation_status", sa.String(32), default="UNKNOWN"),
        sa.Column("source_url", sa.String(512), default=""),
        sa.Column("product_version", sa.String(128), default=""),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_datasets_source", "datasets", ["source"])

    op.create_table(
        "integration_jobs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("sources", sa.String(128), nullable=False),
        sa.Column("parameter", sa.String(64), nullable=False),
        sa.Column("start_date", sa.String(32), nullable=False),
        sa.Column("end_date", sa.String(32), nullable=False),
        sa.Column("bbox_json", sa.Text(), nullable=False),
        sa.Column("depth_m", sa.Float(), nullable=True),
        sa.Column("qc_filtered", sa.Integer(), default=1),
        sa.Column("record_count", sa.Integer(), default=0),
        sa.Column("output_path", sa.String(512), default=""),
        sa.Column("summary_json", sa.Text(), default="{}"),
        sa.Column("status", sa.String(32), default="COMPLETED"),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )

    op.create_table(
        "anomaly_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("parameter", sa.String(64), nullable=False),
        sa.Column("start_date", sa.String(32), nullable=False),
        sa.Column("end_date", sa.String(32), nullable=False),
        sa.Column("bbox_json", sa.Text(), nullable=False),
        sa.Column("contamination", sa.Float(), nullable=False),
        sa.Column("total_samples", sa.Integer(), default=0),
        sa.Column("anomaly_count", sa.Integer(), default=0),
        sa.Column("model_metadata_json", sa.Text(), default="{}"),
        sa.Column("anomalies_json", sa.Text(), default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )

    op.create_table(
        "forecast_runs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("source", sa.String(32), nullable=False),
        sa.Column("parameter", sa.String(64), nullable=False),
        sa.Column("model_type", sa.String(32), nullable=False),
        sa.Column("bbox_json", sa.Text(), nullable=False),
        sa.Column("lookback_days", sa.Integer(), default=30),
        sa.Column("horizon_days", sa.Integer(), default=14),
        sa.Column("mae", sa.Float(), nullable=True),
        sa.Column("rmse", sa.Float(), nullable=True),
        sa.Column("train_samples", sa.Integer(), default=0),
        sa.Column("val_samples", sa.Integer(), default=0),
        sa.Column("test_samples", sa.Integer(), default=0),
        sa.Column("model_path", sa.String(512), default=""),
        sa.Column("config_json", sa.Text(), default="{}"),
        sa.Column("forecast_json", sa.Text(), default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )

    op.create_table(
        "reports",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("title", sa.String(256), nullable=False),
        sa.Column("region_name", sa.String(128), nullable=False),
        sa.Column("start_date", sa.String(32), nullable=False),
        sa.Column("end_date", sa.String(32), nullable=False),
        sa.Column("sources", sa.String(128), nullable=False),
        sa.Column("format", sa.String(16), nullable=False),
        sa.Column("file_path", sa.String(512), nullable=False),
        sa.Column("summary_json", sa.Text(), default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True)),
    )


def downgrade() -> None:
    op.drop_table("reports")
    op.drop_table("forecast_runs")
    op.drop_table("anomaly_runs")
    op.drop_table("integration_jobs")
    op.drop_index("ix_datasets_source", table_name="datasets")
    op.drop_table("datasets")
