import 'package:flutter/material.dart';

String tableStatus(String status) => switch (status) {
  'available' => 'Trống',
  'dining' => 'Đang phục vụ',
  'waiting_payment' => 'Chờ thanh toán',
  _ => 'Tạm khóa',
};

Color tableStatusColor(String status) => switch (status) {
  'available' => const Color(0xFF16794B),
  'waiting_payment' => const Color(0xFF9A5700),
  'dining' => const Color(0xFF2458A6),
  _ => const Color(0xFF667085),
};
