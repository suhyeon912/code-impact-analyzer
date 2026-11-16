package com.gradproject.impact.web;

import java.io.File;
import java.nio.file.Path;

/**
 * 프로젝트 폴더를 찾지 못했을 때의 안내 (3차 UI 개선).
 * Docker(리눅스)로 띄운 서버에 Windows 경로(D:/...)를 넣으면 폴더가 없다고만 나와 원인을 알기 어렵다.
 */
final class PathHints {

    private PathHints() {
    }

    static String folderMissing(String input, Path resolved) {
        String message = "프로젝트 폴더가 없습니다: " + resolved;
        boolean serverIsUnix = File.separatorChar == '/';
        if (serverIsUnix && input != null && input.trim().matches("^[A-Za-z]:[\\\\/].*")) {
            message += " — 서버가 Docker(리눅스)에서 실행 중이라 Windows 경로를 볼 수 없습니다."
                    + " 프로젝트를 workspace 폴더에 넣고 /workspace/<폴더 이름> 으로 등록하십시오.";
        }
        return message;
    }
}
