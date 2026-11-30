<?php
/**
 * Tests for extending board card metadata.
 *
 * @package AlpacaIssueTracker
 */

use Brain\Monkey;
use Brain\Monkey\Filters;
use Brain\Monkey\Functions;

/**
 * Verify that card metadata extensions do not change the shared board cache.
 */
class BoardCardMetaTest extends \PHPUnit\Framework\TestCase {

	/**
	 * Mock a cached board with one issue.
	 */
	protected function setUp(): void {
		parent::setUp();
		Monkey\setUp();

		require_once dirname( __DIR__, 3 ) . '/includes/core/board.php';

		Functions\when( 'alpaistr_get_statuses' )->justReturn( [ (object) [ 'term_id' => 1 ] ] );
		Functions\when( 'wp_list_pluck' )->alias( 'array_column' );
		Functions\when( 'get_option' )->justReturn( 1 );
		Functions\when( 'wp_cache_get' )->justReturn(
			[
				[
					'id'     => 1,
					'issues' => [
						[
							'id'   => 42,
							'meta' => [ 'lastActivity' => 'original' ],
						],
					],
				],
			]
		);
	}

	/**
	 * Tear down the mocked WordPress functions and hooks.
	 */
	protected function tearDown(): void {
		$this->addToAssertionCount( \Mockery::getContainer()->mockery_getExpectationCount() );
		Monkey\tearDown();
		parent::tearDown();
	}

	/**
	 * Extension metadata is resolved for each request without replacing core keys.
	 */
	public function test_filters_cached_board_without_storing_extension_data(): void {
		$hook     = 'alpaistr_board_card_meta';
		$callback = static function ( $meta ) {
			return $meta;
		};
		add_filter( $hook, $callback, 10, 2 );
		Filters\expectApplied( $hook )
			->once()
			->with( [], [ 42 ] )
			->andReturn(
				[
					42 => [
						'heroImage'    => 'https://example.com/image.png',
						'lastActivity' => 'replacement',
					],
				]
			);

		$board = alpaistr_get_board_data();
		$this->assertSame(
			[
				'lastActivity' => 'original',
				'heroImage'    => 'https://example.com/image.png',
			],
			$board[0]['issues'][0]['meta']
		);

		remove_filter( $hook, $callback );
		$board = alpaistr_get_board_data();
		$this->assertSame( [ 'lastActivity' => 'original' ], $board[0]['issues'][0]['meta'] );
	}
}
