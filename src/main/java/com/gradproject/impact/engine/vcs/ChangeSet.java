package com.gradproject.impact.engine.vcs;

import java.util.List;
import java.util.Set;

/**
 * 한 번의 비교로 얻은 변경 내역.
 * 문서 03-pipeline.md 의 2~3 단계 산출물이다.
 */
public final class ChangeSet {

    /** 변경 파일 하나. 경로는 프로젝트 루트 기준이라 그래프 노드의 filePath 와 바로 맞출 수 있다. */
    public record ChangedFile(String repository, String path, String oldPath,
                              ChangeType changeType, Set<Integer> addedLines,
                              Set<Integer> deletedLines) {

        public int churn() {
            return addedLines.size() + deletedLines.size();
        }

        public boolean isSource() {
            return path.endsWith(".java") || path.endsWith(".xml")
                    || path.endsWith(".ts") || path.endsWith(".tsx")
                    || path.endsWith(".js") || path.endsWith(".jsx");
        }
    }

    public enum ChangeType { ADD, MODIFY, DELETE, RENAME, COPY }

    /**
     * 변경된 심볼 하나.
     *
     * @param nodeKey       그래프 노드 키. 매칭 실패 시 null
     * @param reason        왜 변경으로 판정했는지 (line-overlap / file-level)
     * @param changedLines  이 심볼 안에서 바뀐 줄 수
     */
    public record ChangedSymbol(String nodeKey, String filePath, String name,
                                String nodeType, String reason, int changedLines) {
    }

    /** 비교 대상 저장소 하나의 정보. 멀티 저장소 프로젝트를 위해 저장소별로 기록한다. */
    public record RepositoryDiff(String name, String path, String baseRef, String compareRef,
                                 String baseSha, String compareSha, int changedFiles) {
    }

    private ChangeSet() {
    }

    public record Result(List<RepositoryDiff> repositories,
                         List<ChangedFile> files,
                         List<ChangedSymbol> symbols,
                         List<String> warnings) {

        public int totalChurn() {
            return files.stream().mapToInt(ChangedFile::churn).sum();
        }
    }
}
