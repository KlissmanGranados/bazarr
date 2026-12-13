import { FunctionComponent } from "react";
import { Box, Text } from "@mantine/core";

/** Right-hand unit label for numeric inputs, e.g. <Number rightSection={<UnitSuffix unit="s" />} />. */
export const UnitSuffix: FunctionComponent<{ unit: string }> = ({ unit }) => (
  <Box w="3rem" style={{ display: "flex", justifyContent: "flex-end" }}>
    <Text size="xs" px="sm" c="dimmed">
      {unit}
    </Text>
  </Box>
);
