"""Add the table of synchronization references: when somebody speaks in each video.

The table starts empty and is filled as subtitles are synchronized.

Revision ID: e2b6f4a8c091
Revises: a7c3e9d15b82
"""

from alembic import op
import sqlalchemy as sa

revision = 'e2b6f4a8c091'
down_revision = 'a7c3e9d15b82'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # init_db may already have created it from the model
    if sa.inspect(op.get_bind()).has_table('table_sync_references'):
        return
    op.create_table(
        'table_sync_references',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('sonarrEpisodeId', sa.Integer(),
                  sa.ForeignKey('table_episodes.sonarrEpisodeId', ondelete='CASCADE'), nullable=True),
        sa.Column('radarrId', sa.Integer(),
                  sa.ForeignKey('table_movies.radarrId', ondelete='CASCADE'), nullable=True),
        sa.Column('stream', sa.Text(), nullable=False),
        sa.Column('source', sa.Text(), nullable=False),
        sa.Column('file_size', sa.BigInteger(), nullable=False),
        sa.Column('file_mtime', sa.BigInteger(), nullable=False),
        sa.Column('file_id', sa.Integer(), nullable=True),
        sa.Column('speech', sa.LargeBinary(), nullable=False),
        sa.Column('sample_rate', sa.Integer(), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.UniqueConstraint('sonarrEpisodeId', 'stream', name='uc_sync_reference_episode'),
        sa.UniqueConstraint('radarrId', 'stream', name='uc_sync_reference_movie'),
    )


def downgrade() -> None:
    pass
