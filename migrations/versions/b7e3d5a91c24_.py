"""Add audio language override to series and episodes.

Revision ID: b7e3d5a91c24
Revises: 3b8e5d1a7f20
"""

from alembic import op
import sqlalchemy as sa

revision = 'b7e3d5a91c24'
down_revision = '3b8e5d1a7f20'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    for table_name in ('table_shows', 'table_episodes'):
        columns = {column['name'] for column in sa.inspect(bind).get_columns(table_name)}
        if 'audio_language_override' not in columns:
            op.add_column(table_name, sa.Column('audio_language_override', sa.Text(), nullable=True))


def downgrade() -> None:
    pass
