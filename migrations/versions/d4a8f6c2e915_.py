"""Add the table of notification destinations.

The table starts empty: only destinations added by the user exist.

Revision ID: d4a8f6c2e915
Revises: b7e3d5a91c24
"""

from alembic import op
import sqlalchemy as sa

revision = 'd4a8f6c2e915'
down_revision = 'b7e3d5a91c24'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # init_db may already have created it from the model
    if sa.inspect(op.get_bind()).has_table('table_destinations'):
        return
    op.create_table(
        'table_destinations',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('kind', sa.Text(), nullable=False),
        sa.Column('name', sa.Text(), nullable=False),
        sa.Column('enabled', sa.Boolean(), nullable=False),
        sa.Column('config', sa.Text(), nullable=False),
        sa.Column('events', sa.Text(), nullable=False),
        sa.Column('created_at_timestamp', sa.DateTime(), nullable=False),
        sa.Column('updated_at_timestamp', sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    pass
