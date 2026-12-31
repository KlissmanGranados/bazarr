import { anyCutoff } from "@/components/forms/profileOptions";
import { t } from "@/i18n";
import { LanguageNameResolver } from "@/utilities/languages";

// Plain-language summaries of a languages profile configuration. These describe
// configuration only; they never claim a subtitle will be downloaded.

export interface RequirementSummary {
  /** "Requirement" for the first group, "Additional requirement" afterwards. */
  label: string;
  operator: "AND" | "OR";
  /** Languages joined with the relationship word, e.g. "English and Portuguese". */
  languages: string;
  /** Full sentence describing the requirement. */
  text: string;
}

export interface LanguageProfileSummary {
  isEnhanced: boolean;
  requirements: RequirementSummary[];
  completion: string;
  caveats: string[];
  restrictions: string[];
}

export const isAudioConditional = (item: Language.ProfileItem): boolean =>
  item.audioOnlyInclude === "True" || item.audioExclude === "True";

const nameWithType = (item: Language.ProfileItem, name: string): string => {
  if (item.forced === "True") {
    return t("{{name}} (forced)", { name });
  }

  if (item.hi === "True") {
    return t("{{name}} (hearing-impaired)", { name });
  }

  if (item.hi === "Excluded") {
    return t("{{name}} (non hearing-impaired)", { name });
  }

  return name;
};

export const describeLanguage = (
  item: Language.ProfileItem,
  resolveLanguageName: LanguageNameResolver,
): string => {
  return nameWithType(item, resolveLanguageName(item.language));
};

export const describeLanguageCondition = (
  item: Language.ProfileItem,
  resolveLanguageName: LanguageNameResolver,
): string | undefined => {
  const language = resolveLanguageName(item.language);

  if (item.audioOnlyInclude === "True") {
    return t(
      "{{language}} is only searched when a matching audio track is present.",
      { language },
    );
  }

  if (item.audioExclude === "True") {
    return t(
      "{{language}} is only searched when no matching audio track is present.",
      { language },
    );
  }

  return undefined;
};

export const describeGroupLanguages = (
  group: Language.EnhancedGroup,
  resolveLanguageName: LanguageNameResolver,
): string => {
  const languages = group.items.map((item) =>
    describeLanguage(item, resolveLanguageName),
  );

  if (languages.length === 0) {
    return t("no languages");
  }

  return languages.reduce((first, second) =>
    group.operator === "AND"
      ? t("{{first}} and {{second}}", { first, second })
      : t("{{first}} or {{second}}", { first, second }),
  );
};

const requirementSentence = (
  operator: Language.EnhancedGroup["operator"],
  languages: string,
): string =>
  operator === "OR"
    ? t("Any one of {{languages}} subtitles is required.", { languages })
    : t("{{languages}} subtitles are required.", { languages });

const groupItems = (
  profile: Language.Profile,
  groups: readonly Language.EnhancedGroup[],
): Language.ProfileItem[] =>
  profile.profileType === "enhanced"
    ? groups.flatMap((group) => group.items)
    : profile.items;

const completionSentence = (
  profile: Language.Profile,
  groups: readonly Language.EnhancedGroup[],
  resolveLanguageName: LanguageNameResolver,
): string => {
  const { cutoff } = profile;

  if (cutoff === null) {
    return t("Keep searching until every unmet requirement is satisfied.");
  }

  if (profile.profileType === "enhanced") {
    if (cutoff === anyCutoff) {
      return t("Stop searching as soon as any requirement is satisfied.");
    }

    const group = groups.find((value) => value.id === cutoff);

    return group
      ? t("Stop searching once {{languages}} is satisfied.", {
          languages: describeGroupLanguages(group, resolveLanguageName),
        })
      : t("Stop searching once the selected requirement is satisfied.");
  }

  if (cutoff === anyCutoff) {
    return t("Stop searching as soon as any of these languages is found.");
  }

  const item = profile.items.find((value) => value.id === cutoff);

  return item
    ? t("Stop searching once {{language}} subtitles are found.", {
        language: describeLanguage(item, resolveLanguageName),
      })
    : t("Stop searching once the selected language is found.");
};

const summaryCaveats = (
  profile: Language.Profile,
  groups: readonly Language.EnhancedGroup[],
): string[] => {
  const caveats: string[] = [];

  if (groupItems(profile, groups).some(isAudioConditional)) {
    caveats.push(
      t(
        "A requirement with an audio condition counts as satisfied when the audio track does not match, even without downloading a subtitle.",
      ),
    );
  }

  if (profile.cutoff !== null) {
    caveats.push(
      t(
        "Satisfying the stopping rule ends all remaining searches, not only later requirements.",
      ),
    );
  }

  return caveats;
};

export const restrictionSummaries = (profile: Language.Profile): string[] => {
  const restrictions: string[] = [];

  if (profile.tag) {
    restrictions.push(t('Applies to the "{{tag}}" tag', { tag: profile.tag }));
  }

  if (profile.mustContain.length > 0) {
    restrictions.push(
      t("Release name must contain: {{words}}", {
        words: profile.mustContain.join(", "),
      }),
    );
  }

  if (profile.mustNotContain.length > 0) {
    restrictions.push(
      t("Release name must not contain: {{words}}", {
        words: profile.mustNotContain.join(", "),
      }),
    );
  }

  if (profile.originalFormat) {
    restrictions.push(t("Keep the original subtitle format"));
  }

  return restrictions;
};

export const summarizeProfile = (
  profile: Language.Profile,
  resolveLanguageName: LanguageNameResolver,
): LanguageProfileSummary => {
  const isEnhanced = profile.profileType === "enhanced";

  const groups: Language.EnhancedGroup[] = isEnhanced
    ? (profile.groups ?? [])
    : [{ id: 0, operator: "AND", items: profile.items }];

  const requirements = groups.map((group, index) => {
    const languages = describeGroupLanguages(group, resolveLanguageName);

    return {
      label: index === 0 ? t("Requirement") : t("Additional requirement"),
      operator: group.operator,
      languages,
      text: requirementSentence(group.operator, languages),
    };
  });

  return {
    isEnhanced,
    requirements,
    completion: completionSentence(profile, groups, resolveLanguageName),
    caveats: summaryCaveats(profile, groups),
    restrictions: restrictionSummaries(profile),
  };
};
