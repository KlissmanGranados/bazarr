import { FunctionComponent, useCallback, useMemo } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button, Code, List, Stack, Text } from "@mantine/core";
import { faArrowCircleRight, faTrash } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { capitalize } from "lodash";
import { Action, FileBrowser } from "@/components";
import { AppColumnDef as ColumnDef } from "@/components/tables/features";
import SimpleTable from "@/components/tables/SimpleTable";
import {
  moviesEnabledKey,
  pathMappingsKey,
  pathMappingsMovieKey,
  seriesEnabledKey,
} from "@/pages/Settings/keys";
import { useFormActions } from "@/pages/Settings/utilities/FormValues";
import { useSettingValue } from "@/pages/Settings/utilities/hooks";
import { useArrayAction } from "@/utilities";
import { Message } from "./Message";

type SupportType = "sonarr" | "radarr";

const getSupportKey = (type: SupportType) => {
  if (type === "sonarr") {
    return pathMappingsKey;
  } else {
    return pathMappingsMovieKey;
  }
};

const getEnabledKey = (type: SupportType) => {
  if (type === "sonarr") {
    return seriesEnabledKey;
  } else {
    return moviesEnabledKey;
  }
};

interface PathMappingItem {
  from: string;
  to: string;
}

interface TableProps {
  type: SupportType;
}

const PathMappingHelp: FunctionComponent<TableProps> = ({ type }) => {
  const { t } = useTranslation();
  const support = capitalize(type);
  const windowsPath = type === "sonarr" ? "D:\\TV" : "D:\\Movies";
  const bazarrPath = type === "sonarr" ? "/data/tv" : "/data/movies";

  return (
    <Stack gap="xs" data-testid="path-mapping-help">
      <Message>
        {t(
          "Path mappings translate the file paths reported by {{support}} into paths that Bazarr can access on this machine. Each row is a simple substitution: when a path received from {{support}} contains the value in the {{support}} column, that part is replaced by the value in the Bazarr column.",
          { support },
        )}
      </Message>
      <Text size="sm" fw={600}>
        {t("Use path mappings when")}
      </Text>
      <List size="sm" c="dimmed" withPadding>
        <List.Item>
          {t(
            "Bazarr and {{support}} run on different hosts, or in containers with different volume mounts, so the same library is visible at different paths.",
            { support },
          )}
        </List.Item>
        <List.Item>
          <Trans
            i18nKey="A path reported by {{support}} points somewhere Bazarr cannot open — for example {{support}} runs on Windows and reports <1>{{windowsPath}}</1>, while Bazarr runs on Linux and the same files live under <2>{{bazarrPath}}</2>."
            values={{ support, windowsPath, bazarrPath }}
            components={{ 1: <Code />, 2: <Code /> }}
          />
        </List.Item>
      </List>
      <Text size="sm" fw={600}>
        {t("Don’t use path mappings when")}
      </Text>
      <Message>
        {type === "sonarr"
          ? t(
              "Bazarr and {{support}} already share the same filesystem and identical paths. If Bazarr can open your series using the paths reported by {{support}}, leave this list empty — unnecessary mappings can prevent Bazarr from finding your files.",
              { support },
            )
          : t(
              "Bazarr and {{support}} already share the same filesystem and identical paths. If Bazarr can open your movies using the paths reported by {{support}}, leave this list empty — unnecessary mappings can prevent Bazarr from finding your files.",
              { support },
            )}
      </Message>
    </Stack>
  );
};

export const PathMappingTable: FunctionComponent<TableProps> = ({ type }) => {
  const { t } = useTranslation();
  const key = getSupportKey(type);
  const items = useSettingValue<[string, string][]>(key);

  const enabledKey = getEnabledKey(type);
  const enabled = useSettingValue<boolean>(enabledKey, { original: true });

  const { setValue } = useFormActions();

  const updateRow = useCallback(
    (newItems: PathMappingItem[]) => {
      setValue(
        newItems.map((v) => [v.from, v.to]),
        key,
      );
    },
    [key, setValue],
  );

  const addRow = useCallback(() => {
    if (items) {
      const newItems = [...items, ["", ""]];
      setValue(newItems, key);
    }
  }, [items, key, setValue]);

  const data = useMemo<PathMappingItem[]>(
    () => items?.map((v) => ({ from: v[0], to: v[1] })) ?? [],
    [items],
  );

  const action = useArrayAction<PathMappingItem>((fn) => {
    updateRow(fn(data));
  });

  const columns = useMemo<ColumnDef<PathMappingItem>[]>(
    () => [
      {
        header: capitalize(type),
        accessorKey: "from",
        cell: ({ row: { original, index } }) => {
          return (
            <FileBrowser
              type={type}
              defaultValue={original.from}
              onChange={(path) => {
                action.mutate(index, { ...original, from: path });
              }}
            ></FileBrowser>
          );
        },
      },
      {
        id: "arrow",
        cell: () => (
          <FontAwesomeIcon icon={faArrowCircleRight}></FontAwesomeIcon>
        ),
      },
      {
        header: "Bazarr",
        accessorKey: "to",
        cell: ({ row: { original, index } }) => {
          return (
            <FileBrowser
              defaultValue={original.to}
              type="bazarr"
              onChange={(path) => {
                action.mutate(index, { ...original, to: path });
              }}
            ></FileBrowser>
          );
        },
      },
      {
        id: "action",
        header: "",
        accessorKey: "to",
        cell: ({ row: { index } }) => {
          return (
            <Action
              label={t("Remove")}
              icon={faTrash}
              onClick={() => action.remove(index)}
            ></Action>
          );
        },
      },
    ],
    [action, type, t],
  );

  return (
    <Stack gap="sm">
      <PathMappingHelp type={type}></PathMappingHelp>
      {enabled ? (
        <>
          <SimpleTable
            tableStyles={{ emptyText: t("No mapping") }}
            columns={columns}
            data={data}
          ></SimpleTable>
          <Button fullWidth onClick={addRow}>
            {t("Add")}
          </Button>
        </>
      ) : (
        <Message>
          {t("Path Mappings will be available after staged changes are saved")}
        </Message>
      )}
    </Stack>
  );
};
