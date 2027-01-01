"""Add the table of rejected subtitle synchronizations.

Revision ID: a7c3e9d15b82
Revises: d4a8f6c2e915
"""

from alembic import op
import sqlalchemy as sa

revision = 'a7c3e9d15b82'
down_revision = 'd4a8f6c2e915'
branch_labels = None
depends_on = None


def upgrade() -> None:
    # init_db may already have created it from the model
    if sa.inspect(op.get_bind()).has_table('table_rejected_syncs'):
        return
    op.create_table(
        'table_rejected_syncs',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('sonarrSeriesId', sa.Integer(),
                  sa.ForeignKey('table_shows.sonarrSeriesId', ondelete='CASCADE'), nullable=True),
        sa.Column('sonarrEpisodeId', sa.Integer(),
                  sa.ForeignKey('table_episodes.sonarrEpisodeId', ondelete='CASCADE'), nullable=True),
        sa.Column('radarrId', sa.Integer(),
                  sa.ForeignKey('table_movies.radarrId', ondelete='CASCADE'), nullable=True),
        sa.Column('path', sa.Text(), nullable=False),
        sa.Column('language', sa.Text(), nullable=False),
        sa.Column('hi', sa.Boolean(), nullable=False),
        sa.Column('reasons', sa.Text(), nullable=False),
        sa.Column('timestamp', sa.DateTime(), nullable=False),
        sqlite_autoincrement=True,  # an id must never name another file later
    )


def downgrade() -> None:
    pass
