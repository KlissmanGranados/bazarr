import { FunctionComponent, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Code,
  Group,
  NativeSelect,
  PasswordInput,
  Stack,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import {
  useCreateDestination,
  useDestinationEvents,
  useDestinations,
  useTestDestination,
  useUpdateDestination,
} from "@/apis/hooks/destinations";
import { useModals, withModal } from "@/modules/modals";
import { authorizationOf, DestinationValues, kinds } from "./kinds";
import styles from "./Notifications.module.scss";

const variables = [
  "event",
  "media_type",
  "title",
  "message",
  "directory",
  "episode",
  "episode_name",
  "subtitles",
  "subtitles_language",
  "subtitles_language_code2",
  "subtitles_language_code3",
  "subtitles_language_code2_dot",
  "subtitles_language_code3_dot",
  "provider",
  "score",
  "series_id",
  "episode_id",
  "episode_language",
  "episode_language_code2",
  "episode_language_code3",
  "subtitle_id",
  "uploader",
  "release_info",
];

const methods = ["POST", "GET", "PUT", "PATCH", "DELETE"];

interface FieldsProps {
  kind: Destination.Kind;
  destination?: Destination.Item;
  onBack: () => void;
}

const Fields: FunctionComponent<FieldsProps> = ({
  kind,
  destination,
  onBack,
}) => {
  const definition = kinds[kind];
  const config = destination?.config;
  const modals = useModals();
  const { data: catalog } = useDestinationEvents();
  const create = useCreateDestination();
  const update = useUpdateDestination();
  const test = useTestDestination();

  const form = useForm<DestinationValues>({
    initialValues: {
      name: destination?.name ?? definition.label,
      url: config?.url ?? "",
      method: config?.method?.toUpperCase() ?? "POST",
      authorization: authorizationOf(config),
      body: config?.body ?? "",
      username: config?.username ?? "",
      password: config?.password ?? "",
      skipManual: config?.skip_manual ?? false,
    },
    validate: {
      name: (value) => (value.trim() ? null : "A name is required"),
      url: (value) => {
        if (!value.trim()) {
          return "A URL is required";
        }
        if (definition.httpOnly && !/^https?:\/\//i.test(value.trim())) {
          return "The URL must start with http:// or https://";
        }
        return null;
      },
    },
  });

  const save = form.onSubmit((values) => {
    const changes = {
      name: values.name.trim(),
      config: definition.toConfig(values, config),
    };
    const options = { onSuccess: () => modals.closeSelf() };

    if (destination) {
      update.mutate({ id: destination.id, changes }, options);
    } else {
      const events = definition.selectsAllEvents
        ? (catalog?.kinds.find((entry) => entry.kind === kind)?.events ?? [])
        : [];
      create.mutate({ kind, ...changes, events }, options);
    }
  });

  const runTest = () => {
    if (!form.validateField("url").hasError) {
      test.mutate({
        kind,
        config: definition.toConfig(form.getValues(), config),
      });
    }
  };

  const saveError = create.error ?? update.error;

  return (
    <form onSubmit={save} noValidate className={styles.form}>
      <Stack>
        {!destination && (
          <Group justify="space-between">
            <Text fw={600}>2. Connection to {definition.label}</Text>
            <Button variant="subtle" className={styles.button} onClick={onBack}>
              Change kind
            </Button>
          </Group>
        )}
        <TextInput label="Name" {...form.getInputProps("name")} />
        {kind === "webhook" && (
          <NativeSelect
            label="Method"
            data={methods}
            {...form.getInputProps("method")}
          />
        )}
        <TextInput
          label="URL"
          placeholder={definition.urlPlaceholder}
          {...form.getInputProps("url")}
        />
        {kind === "webhook" && (
          <>
            <TextInput
              label="Authorization header (optional)"
              placeholder="Bearer …"
              {...form.getInputProps("authorization")}
            />
            <Textarea
              label="Body template (optional)"
              description="Left empty, the event is sent as JSON."
              rows={4}
              {...form.getInputProps("body")}
            />
            <Stack gap="xs">
              <Text size="sm" c="dimmed">
                Variables for the URL or the body (encoded in the URL):
              </Text>
              <Group gap="xs">
                {variables.map((name) => (
                  <Code key={name}>{`{{${name}}}`}</Code>
                ))}
              </Group>
            </Stack>
          </>
        )}
        {kind === "autoscan" && (
          <>
            <TextInput
              label="Username (optional)"
              {...form.getInputProps("username")}
            />
            <PasswordInput
              label="Password (optional)"
              {...form.getInputProps("password")}
            />
          </>
        )}
        {(kind === "apprise" || kind === "webhook") && (
          <Checkbox
            className={styles.checkbox}
            label="Do not send events caused by a manual search pick or an upload"
            {...form.getInputProps("skipManual", { type: "checkbox" })}
          />
        )}
        {!destination && (
          <Text size="sm" c="dimmed">
            {definition.selectsAllEvents
              ? "It starts with every subtitle file event selected."
              : "It receives nothing until you select events for it."}
          </Text>
        )}
        {test.isSuccess && <Alert color="green">Test sent.</Alert>}
        {test.isError && (
          <Alert color="red" title="Test failed">
            {test.error.message}
          </Alert>
        )}
        {saveError && (
          <Alert color="red" title="Not saved">
            {saveError.message}
          </Alert>
        )}
        <Group justify="right">
          <Button
            variant="default"
            className={styles.button}
            loading={test.isPending}
            onClick={runTest}
          >
            Test
          </Button>
          <Button
            type="submit"
            className={styles.button}
            loading={create.isPending || update.isPending}
            // Its starting events come from the catalog
            disabled={!destination && definition.selectsAllEvents && !catalog}
          >
            Save
          </Button>
        </Group>
      </Stack>
    </form>
  );
};

interface Props {
  destination?: Destination.Item;
  /** Opens the connection screen of a media server that was just added. */
  onServerAdded?: (path: string) => void;
}

const DestinationForm: FunctionComponent<Props> = ({
  destination,
  onServerAdded,
}) => {
  const [kind, setKind] = useState(destination?.kind);
  const modals = useModals();
  const { data: catalog } = useDestinationEvents();
  const { data: destinations } = useDestinations();
  const create = useCreateDestination();

  if (kind) {
    return (
      <Fields
        kind={kind}
        destination={destination}
        onBack={() => setKind(undefined)}
      />
    );
  }

  // A media server has nothing to fill in here, so choosing it adds it.
  const addServer = (server: Destination.Kind, path: string) =>
    create.mutate(
      {
        kind: server,
        name: kinds[server].label,
        config: {},
        events:
          catalog?.kinds.find((entry) => entry.kind === server)?.events ?? [],
      },
      {
        onSuccess: () => {
          modals.closeSelf();
          onServerAdded?.(path);
        },
      },
    );

  const offered = (Object.keys(kinds) as Destination.Kind[]).filter(
    (key) =>
      !kinds[key].server || !destinations?.some((item) => item.kind === key),
  );

  return (
    <Stack>
      <Text fw={600}>1. Choose the kind</Text>
      {offered.map((key) => {
        const { label, description, server } = kinds[key];
        return (
          <UnstyledButton
            key={key}
            className={styles.choice}
            disabled={server && (!catalog || create.isPending)}
            onClick={() =>
              server ? addServer(key, server.path) : setKind(key)
            }
          >
            <Text fw={600}>{label}</Text>
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          </UnstyledButton>
        );
      })}
      {create.error && (
        <Alert color="red" title="Not added">
          {create.error.message}
        </Alert>
      )}
    </Stack>
  );
};

export const DestinationModal = withModal(DestinationForm, "destination-form", {
  size: "lg",
});
