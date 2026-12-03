import React from 'react';
import { DailyProgressReport, Project, UserAccount } from '../types/nikkoh';
import {
  chunkDailyReportPhotoGroups,
  computeManpowerTotals,
  formatDateSlashVN,
  getTomorrowDateIso,
  NIKKOH_DAILY_REPORT_CONTRACTOR,
  NIKKOH_DEFAULT_WORKING_HOURS,
  normalizeLegacyDailyReport,
} from '../utils/dailyReportPdf';

interface DailyReportPrintableSheetProps {
  project: Project;
  report: DailyProgressReport;
  users?: UserAccount[];
  companyLogoUrl?: string;
}

const FONT_SERIF = '"Times New Roman", Times, Georgia, serif';

const CompanyHeader: React.FC<{ companyLogoUrl?: string }> = ({ companyLogoUrl }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingBottom: '8px',
      borderBottom: '1.5px solid #991b1b',
      marginBottom: '8px',
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
      {companyLogoUrl ? (
        <img
          src={companyLogoUrl}
          alt="Nikkoh Logo"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          style={{
            height: '52px',
            maxWidth: '150px',
            objectFit: 'contain',
          }}
        />
      ) : (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <svg
            width="46"
            height="42"
            viewBox="0 0 60 54"
            xmlns="http://www.w3.org/2000/svg"
            style={{ display: 'block' }}
          >
            <polygon points="30,3 57,50 43,50 30,27 17,50 3,50" fill="#b91c1c" />
            <polygon points="30,19 41,39 19,39" fill="#1e293b" />
          </svg>
          <div>
            <div
              style={{
                fontSize: '20px',
                fontWeight: 800,
                letterSpacing: '2px',
                color: '#b91c1c',
                lineHeight: 1,
                fontFamily: 'Arial, Helvetica, sans-serif',
              }}
            >
              NIKKOH
            </div>
            <div
              style={{
                fontSize: '8.5px',
                fontWeight: 700,
                letterSpacing: '1.2px',
                color: '#334155',
                marginTop: '2px',
                fontFamily: 'Arial, Helvetica, sans-serif',
              }}
            >
              CONSTRUCTION &amp; TRADE
            </div>
          </div>
        </div>
      )}
    </div>

    <div
      style={{
        textAlign: 'right',
        fontSize: '10.5px',
        lineHeight: 1.38,
        color: '#111827',
        fontFamily: FONT_SERIF,
      }}
    >
      <div style={{ fontWeight: 700, fontSize: '12.5px', color: '#991b1b' }}>
        Nikkoh Construction and Trade JSC
      </div>
      <div>Website: http://nikkoh.vn</div>
      <div>
        Address: 1st Floor, No. 125 Hoang Van Thai street, Thanh Xuan District, Ha Noi City
      </div>
      <div>Hotline1: 0936056339</div>
    </div>
  </div>
);

const BannerBar: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <div
    style={{
      backgroundColor: '#a6a6a6',
      color: '#000000',
      border: '1px solid #000000',
      textAlign: 'center',
      padding: '5px 8px',
      fontWeight: 700,
      fontSize: '15px',
      letterSpacing: '0.8px',
      textTransform: 'uppercase',
      position: 'relative',
      fontFamily: FONT_SERIF,
    }}
  >
    <span>{title}</span>
    {subtitle && (
      <span
        style={{
          position: 'absolute',
          right: '10px',
          top: '50%',
          transform: 'translateY(-50%)',
          fontSize: '10px',
          fontWeight: 600,
          textTransform: 'none',
          letterSpacing: '0px',
        }}
      >
        {subtitle}
      </span>
    )}
  </div>
);

const BulletList: React.FC<{ items?: string[]; emptyText?: string }> = ({
  items,
  emptyText = '- Không có / None',
}) => {
  const valid = (items ?? []).map((s) => s.trim()).filter(Boolean);
  if (valid.length === 0) {
    return <div style={{ color: '#4b5563', fontStyle: 'italic' }}>{emptyText}</div>;
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
      {valid.map((item, idx) => (
        <div key={idx} style={{ display: 'flex', alignItems: 'flex-start', gap: '5px' }}>
          <span style={{ fontWeight: 700 }}>-</span>
          <span style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{item}</span>
        </div>
      ))}
    </div>
  );
};

export const DailyReportPrintableSheet: React.FC<DailyReportPrintableSheetProps> = ({
  project,
  report,
  users = [],
  companyLogoUrl,
}) => {
  const data = normalizeLegacyDailyReport(report, project, users);
  const todayLabel = formatDateSlashVN(data.date);
  const tomorrowLabel = formatDateSlashVN(data.tomorrowDate || getTomorrowDateIso(data.date));
  const manpowerRows = data.manpowerRows ?? [];
  const { todayTotal, tomorrowTotal } = computeManpowerTotals(manpowerRows);
  const photoPages = chunkDailyReportPhotoGroups(data.photoGroups ?? [], 3);
  const totalPages = 1 + photoPages.length;

  const pageBoxStyle: React.CSSProperties = {
    width: '794px',
    minHeight: '1123px',
    boxSizing: 'border-box',
    backgroundColor: '#ffffff',
    color: '#000000',
    padding: '26px 32px 24px 32px',
    fontFamily: FONT_SERIF,
    fontSize: '11.5px',
    lineHeight: 1.4,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    margin: '0 auto 16px auto',
    border: '1px solid #d1d5db',
  };

  const cellStyle: React.CSSProperties = {
    border: '1px solid #000000',
    padding: '5px 8px',
    verticalAlign: 'top',
  };

  const sectionTitleCellStyle: React.CSSProperties = {
    border: '1px solid #000000',
    backgroundColor: '#e5e7eb',
    padding: '4px 8px',
    fontWeight: 700,
    fontSize: '11.5px',
    textTransform: 'uppercase',
    color: '#000000',
  };

  return (
    <div style={{ backgroundColor: '#ffffff' }}>
      {/* ==================== PAGE 1: DAILY REPORT SUMMARY ==================== */}
      <div className="daily-report-pdf-page" style={pageBoxStyle}>
        <div>
          <CompanyHeader companyLogoUrl={companyLogoUrl} />
          <BannerBar title="DAILY REPORT" subtitle={`Page 1 / ${totalPages}`} />

          {/* Project Info Block */}
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              marginTop: '6px',
              marginBottom: '8px',
              fontSize: '11px',
            }}
          >
            <tbody>
              <tr>
                <td style={{ ...cellStyle, width: '63%' }}>
                  <strong>Project name: </strong>
                  <span>{data.projectName || project.name}</span>
                  {project.code ? (
                    <span style={{ color: '#374151' }}> ({project.code})</span>
                  ) : null}
                </td>
                <td style={{ ...cellStyle, width: '37%' }}>
                  <strong>Submission Date: </strong>
                  <span>{todayLabel}</span>
                </td>
              </tr>
              <tr>
                <td style={cellStyle}>
                  <strong>Location: </strong>
                  <span>{data.location || project.location || '---'}</span>
                </td>
                <td style={cellStyle}>
                  <strong>Working hour: </strong>
                  <span>{data.workingHours || NIKKOH_DEFAULT_WORKING_HOURS}</span>
                </td>
              </tr>
              <tr>
                <td style={cellStyle}>
                  <strong>Contractor: </strong>
                  <span>{data.contractorName || NIKKOH_DAILY_REPORT_CONTRACTOR}</span>
                </td>
                <td style={cellStyle}>
                  <strong>Actual Progress: </strong>
                  <span style={{ fontWeight: 700, color: '#991b1b' }}>
                    {typeof data.actualProgressPercent === 'number'
                      ? `${data.actualProgressPercent}%`
                      : '---'}
                  </span>
                </td>
              </tr>
              <tr>
                <td style={cellStyle}>
                  <strong>Schedule: </strong>
                  <span>
                    From {formatDateSlashVN(data.scheduleFrom || project.startDate) || '---'}
                    {'  -  '}
                    To {formatDateSlashVN(data.scheduleTo || project.endDate) || '---'}
                  </span>
                </td>
                <td style={cellStyle}>
                  <div>
                    <strong>PM: </strong>
                    <span>{data.pmName || '---'}</span>
                  </div>
                  <div>
                    <strong>Site Engineer: </strong>
                    <span>{data.siteEngineerName || data.reporterName}</span>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>

          {/* Main 2-column TODAY / TOMORROW Table */}
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              tableLayout: 'fixed',
              fontSize: '11px',
            }}
          >
            <thead>
              <tr>
                <th
                  style={{
                    ...cellStyle,
                    width: '50%',
                    backgroundColor: '#bfbfbf',
                    textAlign: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                    padding: '6px 8px',
                  }}
                >
                  TODAY ({todayLabel})
                </th>
                <th
                  style={{
                    ...cellStyle,
                    width: '50%',
                    backgroundColor: '#bfbfbf',
                    textAlign: 'center',
                    fontWeight: 700,
                    fontSize: '12px',
                    padding: '6px 8px',
                  }}
                >
                  TOMORROW ({tomorrowLabel})
                </th>
              </tr>
            </thead>
            <tbody>
              {/* A: MAN POWER SUMMARY */}
              <tr>
                <td style={sectionTitleCellStyle}>A: MAN POWER SUMMARY</td>
                <td style={sectionTitleCellStyle}>A: MAN POWER SUMMARY</td>
              </tr>
              <tr>
                <td style={{ ...cellStyle, padding: '4px 6px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5px' }}>
                    <tbody>
                      {manpowerRows.length === 0 ? (
                        <tr>
                          <td style={{ color: '#4b5563', fontStyle: 'italic', padding: '3px 2px' }}>
                            - Chưa ghi nhận nhân lực
                          </td>
                        </tr>
                      ) : (
                        manpowerRows.map((row) => (
                          <tr key={`t-${row.id}`}>
                            <td
                              style={{
                                borderBottom: '1px dotted #9ca3af',
                                padding: '2.5px 4px',
                              }}
                            >
                              {row.role}
                            </td>
                            <td
                              style={{
                                borderBottom: '1px dotted #9ca3af',
                                padding: '2.5px 4px',
                                textAlign: 'right',
                                width: '56px',
                                fontWeight: 700,
                              }}
                            >
                              {row.todayCount}
                            </td>
                          </tr>
                        ))
                      )}
                      <tr>
                        <td
                          style={{
                            padding: '4px 4px 2px 4px',
                            fontWeight: 700,
                            borderTop: '1px solid #000000',
                          }}
                        >
                          Total
                        </td>
                        <td
                          style={{
                            padding: '4px 4px 2px 4px',
                            textAlign: 'right',
                            fontWeight: 700,
                            borderTop: '1px solid #000000',
                          }}
                        >
                          {todayTotal}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </td>
                <td style={{ ...cellStyle, padding: '4px 6px' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '10.5px' }}>
                    <tbody>
                      {manpowerRows.length === 0 ? (
                        <tr>
                          <td style={{ color: '#4b5563', fontStyle: 'italic', padding: '3px 2px' }}>
                            - Chưa dự kiến nhân lực
                          </td>
                        </tr>
                      ) : (
                        manpowerRows.map((row) => (
                          <tr key={`tm-${row.id}`}>
                            <td
                              style={{
                                borderBottom: '1px dotted #9ca3af',
                                padding: '2.5px 4px',
                              }}
                            >
                              {row.role}
                            </td>
                            <td
                              style={{
                                borderBottom: '1px dotted #9ca3af',
                                padding: '2.5px 4px',
                                textAlign: 'right',
                                width: '56px',
                                fontWeight: 700,
                              }}
                            >
                              {row.tomorrowCount}
                            </td>
                          </tr>
                        ))
                      )}
                      <tr>
                        <td
                          style={{
                            padding: '4px 4px 2px 4px',
                            fontWeight: 700,
                            borderTop: '1px solid #000000',
                          }}
                        >
                          Total
                        </td>
                        <td
                          style={{
                            padding: '4px 4px 2px 4px',
                            textAlign: 'right',
                            fontWeight: 700,
                            borderTop: '1px solid #000000',
                          }}
                        >
                          {tomorrowTotal}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>

              {/* B. MATERIAL HANDLING */}
              <tr>
                <td style={sectionTitleCellStyle}>B. MATERIAL HANDLING</td>
                <td style={sectionTitleCellStyle}>B. MATERIAL HANDLING</td>
              </tr>
              <tr>
                <td style={{ ...cellStyle, minHeight: '72px' }}>
                  <div style={{ minHeight: '62px' }}>
                    <BulletList items={data.todayMaterials} />
                  </div>
                </td>
                <td style={{ ...cellStyle, minHeight: '72px' }}>
                  <div style={{ minHeight: '62px' }}>
                    <BulletList items={data.tomorrowMaterials} />
                  </div>
                </td>
              </tr>

              {/* C: WORK CONTENT */}
              <tr>
                <td style={sectionTitleCellStyle}>C: WORK CONTENT</td>
                <td style={sectionTitleCellStyle}>C: WORK CONTENT</td>
              </tr>
              <tr>
                <td style={cellStyle}>
                  <div style={{ minHeight: '130px' }}>
                    <BulletList items={data.todayWorkContent} />
                  </div>
                </td>
                <td style={cellStyle}>
                  <div style={{ minHeight: '130px' }}>
                    <BulletList items={data.tomorrowWorkContent} />
                  </div>
                </td>
              </tr>

              {/* D: INCIDENT, CHANGE */}
              <tr>
                <td style={sectionTitleCellStyle}>D: INCIDENT, CHANGE</td>
                <td style={sectionTitleCellStyle}>D: INCIDENT, CHANGE</td>
              </tr>
              <tr>
                <td style={cellStyle}>
                  <div style={{ minHeight: '56px' }}>
                    <BulletList items={data.todayIncidents} />
                  </div>
                </td>
                <td style={cellStyle}>
                  <div style={{ minHeight: '56px' }}>
                    <BulletList items={data.tomorrowIncidents} />
                  </div>
                </td>
              </tr>

              {/* E: Issue (Full width bottom section) */}
              <tr>
                <td colSpan={2} style={sectionTitleCellStyle}>
                  E: Issue
                </td>
              </tr>
              <tr>
                <td colSpan={2} style={cellStyle}>
                  <div style={{ minHeight: '70px' }}>
                    <BulletList items={data.issues} />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Footer Signature Row */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            paddingTop: '12px',
            fontSize: '10.5px',
            color: '#1f2937',
          }}
        >
          <div>
            <strong>Prepared by (Site Engineer):</strong> {data.siteEngineerName || data.reporterName}
          </div>
          <div>
            <strong>Reviewed by (Project Manager):</strong> {data.pmName || '____________________'}
          </div>
        </div>
      </div>

      {/* ==================== PAGE 2+: PROGRESS PHOTOS (MAX 3 PER A4 PAGE) ==================== */}
      {photoPages.map((groupChunk, pageIdx) => (
        <div
          key={`photos-page-${pageIdx}`}
          className="daily-report-pdf-page"
          style={pageBoxStyle}
        >
          <div>
            <CompanyHeader companyLogoUrl={companyLogoUrl} />
            <BannerBar
              title="PROGRESS PHOTOS"
              subtitle={`Page ${pageIdx + 2} / ${totalPages}`}
            />

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: '10.5px',
                padding: '5px 2px',
                color: '#111827',
              }}
            >
              <span>
                <strong>Project:</strong> {data.projectName || project.name} ({project.code})
              </span>
              <span>
                <strong>Date:</strong> {todayLabel}
              </span>
            </div>

            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                tableLayout: 'fixed',
                marginTop: '2px',
              }}
            >
              <thead>
                <tr>
                  <th
                    style={{
                      ...cellStyle,
                      width: '40%',
                      backgroundColor: '#bfbfbf',
                      textAlign: 'center',
                      fontWeight: 700,
                      fontSize: '12px',
                      padding: '5px 8px',
                    }}
                  >
                    LOCATION
                  </th>
                  <th
                    style={{
                      ...cellStyle,
                      width: '60%',
                      backgroundColor: '#bfbfbf',
                      textAlign: 'center',
                      fontWeight: 700,
                      fontSize: '12px',
                      padding: '5px 8px',
                    }}
                  >
                    PHOTOS
                  </th>
                </tr>
              </thead>
              <tbody>
                {groupChunk.map((group) => {
                  const locImg = group.locationImageUrl || data.layoutMapUrl;
                  const photos = (group.photoUrls ?? []).slice(0, 2);
                  return (
                    <tr key={group.id}>
                      {/* Left cell: Location map + numbered badge */}
                      <td
                        style={{
                          ...cellStyle,
                          height: '275px',
                          padding: '6px',
                          position: 'relative',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            marginBottom: '5px',
                          }}
                        >
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              width: '22px',
                              height: '22px',
                              borderRadius: '9999px',
                              backgroundColor: '#b91c1c',
                              color: '#ffffff',
                              fontWeight: 700,
                              fontSize: '11px',
                              flexShrink: 0,
                            }}
                          >
                            {group.index}
                          </span>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 700,
                              color: '#111827',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {group.caption?.trim() || `Vị trí số ${group.index}`}
                          </span>
                        </div>

                        <div
                          style={{
                            width: '100%',
                            height: '234px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: '#f8fafc',
                            border: '1px solid #cbd5e1',
                            overflow: 'hidden',
                          }}
                        >
                          {locImg ? (
                            <img
                              src={locImg}
                              alt={`Location ${group.index}`}
                              crossOrigin="anonymous"
                              referrerPolicy="no-referrer"
                              style={{
                                width: '100%',
                                height: '100%',
                                objectFit: 'contain',
                                display: 'block',
                              }}
                            />
                          ) : (
                            <span style={{ fontSize: '10px', color: '#64748b' }}>
                              Sơ đồ mặt bằng vị trí #{group.index}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Right cell: 1 or 2 site photos */}
                      <td
                        style={{
                          ...cellStyle,
                          height: '275px',
                          padding: '6px',
                        }}
                      >
                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: photos.length > 1 ? '1fr 1fr' : '1fr',
                            gap: '6px',
                            width: '100%',
                            height: '260px',
                          }}
                        >
                          {photos.length === 0 ? (
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                backgroundColor: '#f8fafc',
                                border: '1px dashed #cbd5e1',
                                color: '#64748b',
                                fontSize: '10.5px',
                              }}
                            >
                              Chưa có ảnh hiện trường
                            </div>
                          ) : (
                            photos.map((url, photoIdx) => (
                              <div
                                key={`${group.id}-p-${photoIdx}`}
                                style={{
                                  width: '100%',
                                  height: '260px',
                                  overflow: 'hidden',
                                  border: '1px solid #cbd5e1',
                                  backgroundColor: '#f8fafc',
                                }}
                              >
                                <img
                                  src={url}
                                  alt={`Progress photo ${group.index}.${photoIdx + 1}`}
                                  crossOrigin="anonymous"
                                  referrerPolicy="no-referrer"
                                  style={{
                                    width: '100%',
                                    height: '100%',
                                    objectFit: 'cover',
                                    display: 'block',
                                  }}
                                />
                              </div>
                            ))
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: '9.5px',
              color: '#4b5563',
              paddingTop: '8px',
            }}
          >
            <span>NIKKOH Construction &amp; Trade JSC — Daily Site Progress Report</span>
            <span>
              Page {pageIdx + 2} / {totalPages}
            </span>
          </div>
        </div>
      ))}
    </div>
  );
};
