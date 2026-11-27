package com.gradproject.impact.engine.parser.mybatis;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** 컬럼 수준 데이터 결합에 쓰는 컬럼 추출. 문서 06-impact-algorithm.md 6.6.1. */
class SqlColumnExtractionTest {

    @Test
    void update_는_SET_컬럼만_쓰기로_본다() {
        SqlTableExtractor.Result r = SqlTableExtractor.extract(
                "UPDATE PT_MEMBER SET MEMBER_NM = ?, ROLE_CD = ? WHERE MEMBER_ID = ?");
        assertThat(r.writeColumns().get("PT_MEMBER")).containsExactlyInAnyOrder("MEMBER_NM", "ROLE_CD");
        assertThat(r.columns().get("PT_MEMBER")).contains("MEMBER_NM", "ROLE_CD", "MEMBER_ID");
    }

    @Test
    void insert_와_delete_는_행_전체가_바뀐다() {
        assertThat(SqlTableExtractor.extract("INSERT INTO PT_MEMBER (MEMBER_ID) VALUES (?)")
                .writeColumns().get("PT_MEMBER")).containsExactly("*");
        assertThat(SqlTableExtractor.extract("DELETE FROM PT_MEMBER WHERE MEMBER_ID = ?")
                .writeColumns().get("PT_MEMBER")).containsExactly("*");
    }

    @Test
    void 별칭을_테이블로_풀고_테이블별로_나눈다() {
        SqlTableExtractor.Result r = SqlTableExtractor.extract(
                "SELECT m.MEMBER_ID, m.MEMBER_NM, r.ROLE_NM FROM PT_MEMBER m "
                        + "LEFT JOIN PT_MEMBER_ROLE r ON m.ROLE_CD = r.ROLE_CD");
        assertThat(r.columns().get("PT_MEMBER")).containsExactlyInAnyOrder("MEMBER_ID", "MEMBER_NM", "ROLE_CD");
        assertThat(r.columns().get("PT_MEMBER_ROLE")).containsExactlyInAnyOrder("ROLE_NM", "ROLE_CD");
    }

    @Test
    void 별표는_전체_컬럼() {
        assertThat(SqlTableExtractor.extract("SELECT * FROM PT_MEMBER").columns().get("PT_MEMBER"))
                .contains("*");
        assertThat(SqlTableExtractor.extract("SELECT m.* FROM PT_MEMBER m JOIN PT_ROLE r ON m.ROLE_CD = r.ROLE_CD")
                .columns().get("PT_MEMBER")).contains("*");
    }

    @Test
    void 별칭_없는_컬럼은_테이블이_여럿이면_모두에_건다() {
        SqlTableExtractor.Result r = SqlTableExtractor.extract(
                "SELECT MEMBER_NM FROM PT_MEMBER m JOIN PT_ROLE r ON m.ROLE_CD = r.ROLE_CD");
        assertThat(r.columns().get("PT_MEMBER")).contains("MEMBER_NM");
        assertThat(r.columns().get("PT_ROLE")).contains("MEMBER_NM");
    }

    @Test
    void 정규식으로_후퇴하면_컬럼을_모른다() {
        SqlTableExtractor.Result r = SqlTableExtractor.extract("SELECT A FROM PT_MEMBER WHERE (+) ??? broken");
        if (r.method() == SqlTableExtractor.Method.REGEX) {
            assertThat(r.columns()).isEmpty();
        }
    }
}
