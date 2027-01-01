"""Keep a synchronization reference per track of the video, and mark the one that is used when no track is asked for.

Revision ID: a9d2c5e7f418
Revises: f4d1b7e9a362
"""

from alembic import op
import sqlalchemy as sa

revision = 'a9d2c5e7f418'
down_revision = 'f4d1b7e9a362'
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    # init_db may already have created it from the model
    if 'chosen' not in {column['name'] for column in sa.inspect(bind).get_columns('table_sync_references')}:
        op.add_column('table_sync_references',
                      sa.Column('chosen', sa.Boolean(), nullable=False, server_default=sa.false()))

    # the chosen one was stored as "auto", and its source says the track: "subtitles 1, eng"
    table = sa.table('table_sync_references', *(sa.column(name) for name in (
        'id', 'sonarrEpisodeId', 'radarrId', 'stream', 'source')), sa.column('chosen', sa.Boolean()))
    for row in bind.execute(sa.select(table).where(table.c.stream == 'auto')).all():
        kind, position = row.source.split(',')[0].split(' ')
        stream = f'{kind[0]}:{position}'
        bind.execute(sa.delete(table).where(table.c.stream == stream,
                                            table.c.sonarrEpisodeId.is_not_distinct_from(row.sonarrEpisodeId),
                                            table.c.radarrId.is_not_distinct_from(row.radarrId)))
        bind.execute(sa.update(table).where(table.c.id == row.id).values(stream=stream, chosen=True))


def downgrade() -> None:
    pass
