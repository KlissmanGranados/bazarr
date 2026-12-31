import React, { FunctionComponent, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  BackgroundImage,
  Badge,
  BadgeProps,
  Box,
  Grid,
  Group,
  HoverCard,
  Image,
  List,
  Stack,
  Text,
  Title,
  Tooltip,
} from "@mantine/core";
import {
  faFolder,
  faBookmark as farBookmark,
} from "@fortawesome/free-regular-svg-icons";
import {
  faBookmark,
  faClone,
  faMusic,
  faStream,
  faTags,
  IconDefinition,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useLanguages } from "@/apis/hooks/languages";
import LanguageProfileRules from "@/components/bazarr/LanguageProfileRules";
import { BuildKey } from "@/utilities";
import {
  normalizeAudioLanguage,
  useLanguageProfileBy,
} from "@/utilities/languages";

interface Props {
  item: Item.Base | null;
  details?: { icon: IconDefinition; text: string }[];
}

const ItemOverview: FunctionComponent<Props> = (props) => {
  const { item, details } = props;
  const { t } = useTranslation();

  const detailBadges = useMemo(() => {
    const badges: (React.JSX.Element | null)[] = [];

    if (item) {
      badges.push(
        <ItemBadge
          key="file-path"
          icon={faFolder}
          title={t("File Path")}
          styles={{
            root: { overflow: "unset" },
            label: { overflow: "hidden" },
          }}
        >
          <Tooltip
            label={item.path}
            multiline
            style={{ overflowWrap: "anywhere" }}
            events={{ hover: true, focus: false, touch: true }}
          >
            <span>{item.path}</span>
          </Tooltip>
        </ItemBadge>,
      );

      badges.push(
        ...(details?.map((val, idx) => (
          <ItemBadge key={BuildKey(idx, "detail", val.text)} icon={val.icon}>
            {val.text}
          </ItemBadge>
        )) ?? []),
      );

      if (item.tags.length > 0) {
        badges.push(
          <ItemBadge key="tags" icon={faTags} title={t("Tags")}>
            {item.tags.join("|")}
          </ItemBadge>,
        );
      }
    }

    return badges;
  }, [details, item, t]);

  const { data: languages } = useLanguages();
  // Series only: an audio language set in Bazarr replaces the one Sonarr reports
  const audioOverride =
    item && "audioLanguageOverride" in item
      ? (item as Item.Series).audioLanguageOverride
      : null;

  const audioBadges = useMemo(
    () =>
      audioOverride
        ? [
            <Tooltip
              key="audio-override"
              label={t("Set in Bazarr, overrides Sonarr")}
            >
              <Group gap={4} wrap="nowrap">
                <ItemBadge icon={faMusic} title={t("Audio Language")}>
                  {languages?.find((v) => v.code2 === audioOverride)?.name ??
                    audioOverride.toUpperCase()}
                </ItemBadge>
                <Badge size="xs" variant="light" color="yellow">
                  {t("edited")}
                </Badge>
              </Group>
            </Tooltip>,
          ]
        : (item?.audioLanguage.map((v, idx) => (
            <ItemBadge
              key={BuildKey(idx, "audio", v.code2)}
              icon={faMusic}
              title={t("Audio Language")}
            >
              {normalizeAudioLanguage(v.name)}
            </ItemBadge>
          )) ?? []),
    [item, audioOverride, languages, t],
  );

  const profile = useLanguageProfileBy(item?.profileId);

  const languageBadges = useMemo(() => {
    const badges: (React.JSX.Element | null)[] = [];

    if (profile) {
      badges.push(
        <ItemBadge
          key="language-profile"
          icon={faStream}
          title={t("Languages Profile")}
        >
          {profile.name}
        </ItemBadge>,
      );

      badges.push(
        <LanguageProfileRules
          key="language-profile-rules"
          profile={profile}
        ></LanguageProfileRules>,
      );
    }

    return badges;
  }, [profile, t]);

  const content = (
    <Grid
      align="flex-start"
      grow
      gap="xs"
      p={24}
      m={0}
      style={{
        // Fixed dark scrim over the (optional) fanart backdrop. This is
        // intentionally theme-independent so the white text below stays
        // readable in both light and dark mode.
        backgroundColor: "rgba(0,0,0,0.7)",
      }}
      styles={{
        inner: { flexWrap: "nowrap" },
      }}
    >
      <Grid.Col span={1} visibleFrom="sm">
        <Image
          src={item?.poster || undefined}
          mx="auto"
          w="100%"
          maw="250px"
          fit="cover"
          // Reserve the poster's 2:3 footprint up front (scaled by width, no
          // fixed height) so the layout doesn't shift when the image loads.
          style={{ aspectRatio: "2 / 3" }}
        ></Image>
      </Grid.Col>
      <Grid.Col span={8} maw="100%" style={{ overflow: "hidden" }}>
        <Stack align="flex-start" gap="xs" mx={6}>
          <Group align="flex-start" wrap="nowrap" maw="100%">
            <Title my={0}>
              <Text inherit c="white">
                <Box component="span" mr={12}>
                  <Tooltip
                    label={item?.monitored ? t("Monitored") : t("Unmonitored")}
                  >
                    <FontAwesomeIcon
                      icon={item?.monitored ? faBookmark : farBookmark}
                    ></FontAwesomeIcon>
                  </Tooltip>
                </Box>
                {item?.title}
              </Text>
            </Title>
            <HoverCard position="bottom" withArrow>
              <HoverCard.Target>
                <Text hidden={item?.alternativeTitles.length === 0} c="white">
                  <FontAwesomeIcon icon={faClone} />
                </Text>
              </HoverCard.Target>
              <HoverCard.Dropdown>
                <List>
                  {item?.alternativeTitles.map((v, idx) => (
                    <List.Item key={BuildKey(idx, v)}>{v}</List.Item>
                  ))}
                </List>
              </HoverCard.Dropdown>
            </HoverCard>
          </Group>
          <Group gap="xs" maw="100%">
            {detailBadges}
          </Group>
          <Group gap="xs" maw="100%">
            {audioBadges}
          </Group>
          <Group gap="xs" maw="100%">
            {languageBadges}
          </Group>
          <Text size="sm" c="white">
            {item?.overview}
          </Text>
        </Stack>
      </Grid.Col>
    </Grid>
  );

  if (item?.fanart) {
    return <BackgroundImage src={item.fanart}>{content}</BackgroundImage>;
  }

  return content;
};

type ItemBadgeProps = Omit<BadgeProps, "leftSection"> & {
  icon: IconDefinition;
  title?: string;
};

const ItemBadge: FunctionComponent<ItemBadgeProps> = ({
  icon,
  title,
  ...props
}) => (
  <Badge
    leftSection={<FontAwesomeIcon icon={icon}></FontAwesomeIcon>}
    variant="light"
    radius="sm"
    size="sm"
    style={{ textTransform: "none" }}
    aria-label={title}
    {...props}
  ></Badge>
);

export default ItemOverview;
