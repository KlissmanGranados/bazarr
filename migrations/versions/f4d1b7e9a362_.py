"""Keep the failed jobs in the same table as the rejected subtitle synchronizations.

Revision ID: f4d1b7e9a362
Revises: e2b6f4a8c091
"""

from alembic import op
import sqlalchemy as sa

revision = 'f4d1b7e9a362'
down_revision = 'e2b6f4a8c091'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # init_db may already have created it from the model
    if 'job_name' in {column['name'] for column in sa.inspect(op.get_bind()).get_columns('table_rejected_syncs')}:
        return
    op.add_column('table_rejected_syncs', sa.Column('job_name', sa.Text(), nullable=True))


def downgrade() -> None:
    pass
