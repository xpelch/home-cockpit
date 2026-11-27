export function fileBasename(relativePath: string): string {
  const parts = relativePath.split("/");
  return parts[parts.length - 1] ?? relativePath;
}

function filePriorityRank(relativePath: string): number {
  const upperName = fileBasename(relativePath).toUpperCase();
  if (upperName.startsWith("EXPLAIN")) {
    return 0;
  }
  if (upperName.startsWith("PLAN")) {
    return 1;
  }
  if (upperName.startsWith("REVIEW")) {
    return 2;
  }
  if (upperName.startsWith("ISSUE")) {
    return 3;
  }
  if (upperName.startsWith("STATE")) {
    return 4;
  }
  if (upperName.endsWith(".MD")) {
    return 5;
  }
  return 6;
}

export function prioritizeTicketFiles(files: readonly string[]): readonly string[] {
  return [...files].sort((leftPath, rightPath) => {
    const rankDiff = filePriorityRank(leftPath) - filePriorityRank(rightPath);
    if (rankDiff !== 0) {
      return rankDiff;
    }
    return fileBasename(leftPath).localeCompare(fileBasename(rightPath));
  });
}

export function isMarkdownPath(filePath: string): boolean {
  return filePath.toLowerCase().endsWith(".md");
}
